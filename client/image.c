// A one-shot GTK image decoder. Read one bounded image from the pipe.
// Pass only the requested viewport back to the client, as a new PNG.
// No filenames or file dialog paths cross this boundary.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <unistd.h>

// Stable GdkPixbuf 2 ABI subset, also buildable on the minimal GTK runtime
// image. The development build checks the calls against the distro headers.
#if __has_include(<gdk-pixbuf/gdk-pixbuf.h>)
#include <gdk-pixbuf/gdk-pixbuf.h>
#else
typedef struct _GdkPixbuf GdkPixbuf;
typedef struct _GdkPixbufLoader GdkPixbufLoader;
typedef struct _GError GError;
extern GdkPixbufLoader *gdk_pixbuf_loader_new_with_type(const char *, GError **);
extern int gdk_pixbuf_loader_write(GdkPixbufLoader *, const unsigned char *, size_t, GError **);
extern int gdk_pixbuf_loader_close(GdkPixbufLoader *, GError **);
extern GdkPixbuf *gdk_pixbuf_loader_get_pixbuf(GdkPixbufLoader *);
extern GdkPixbuf *gdk_pixbuf_apply_embedded_orientation(GdkPixbuf *);
extern GdkPixbuf *gdk_pixbuf_new_subpixbuf(GdkPixbuf *, int, int, int, int);
extern int gdk_pixbuf_get_width(const GdkPixbuf *);
extern int gdk_pixbuf_get_height(const GdkPixbuf *);
extern int gdk_pixbuf_save_to_bufferv(GdkPixbuf *, char **, size_t *, const char *, char **, char **, GError **);
extern void g_object_unref(void *);
extern void g_free(void *);
#endif

#define MIB (1024u * 1024u)

static void limit(int resource, rlim_t cap) {
    struct rlimit old;
    if (getrlimit(resource, &old)) exit(1);
    if (old.rlim_max < cap) cap = old.rlim_max;
    const struct rlimit bounds = { cap, cap };
    if (setrlimit(resource, &bounds)) exit(1);
}

static int digit(const char *value) {
    if (value[0] < '0' || value[0] > '9' || value[1]) exit(1);
    return value[0] - '0';
}

int main(int argc, char **argv) {
    if (argc != 5 || (strcmp(argv[1], "png") && strcmp(argv[1], "jpeg"))) return 1;
    int zoom = digit(argv[2]), x = digit(argv[3]), y = digit(argv[4]);
    if (zoom < 1 || zoom > 5 || x > 2 * (zoom - 1) || y > 2 * (zoom - 1)) return 1;
    limit(RLIMIT_CORE, 0);
    limit(RLIMIT_CPU, 5);
    limit(RLIMIT_AS, 256 * MIB);
    alarm(8);

    GdkPixbufLoader *decoder = gdk_pixbuf_loader_new_with_type(argv[1], NULL);
    if (!decoder) return 2;
    unsigned char buf[32768];
    size_t total = 0, length;
    while ((length = fread(buf, 1, sizeof buf, stdin))) {
        total += length;
        if (total > 8 * MIB || !gdk_pixbuf_loader_write(decoder, buf, length, NULL)) return 2;
    }
    if (!total || ferror(stdin) || !gdk_pixbuf_loader_close(decoder, NULL)) return 2;
    GdkPixbuf *raw = gdk_pixbuf_loader_get_pixbuf(decoder);
    if (!raw) return 2;
    int width = gdk_pixbuf_get_width(raw), height = gdk_pixbuf_get_height(raw);
    if (width <= 0 || height <= 0 || width > 4096 || height > 4096 || width * height > 8 * 1024 * 1024) return 2;
    GdkPixbuf *image = gdk_pixbuf_apply_embedded_orientation(raw);
    if (!image) return 2;
    g_object_unref(decoder);
    width = gdk_pixbuf_get_width(image);
    height = gdk_pixbuf_get_height(image);
    // Consecutive pan positions overlap, including along the final edge.
    int w = (width + zoom - 1) / zoom, h = (height + zoom - 1) / zoom;
    int steps = zoom > 1 ? 2 * (zoom - 1) : 1;
    GdkPixbuf *tile = gdk_pixbuf_new_subpixbuf(image, x * (width - w) / steps,
                                               y * (height - h) / steps, w, h);
    char *png = NULL;
    if (!tile || !gdk_pixbuf_save_to_bufferv(tile, &png, &length, "png", NULL, NULL, NULL)) return 2;
    if (!length || length > 36 * MIB || fwrite(png, 1, length, stdout) != length || fflush(stdout)) return 3;
    g_free(png);
    g_object_unref(tile);
    g_object_unref(image);
    return 0;
}
