# Run only within the isolated Xvfb display at the default 940x740 window size.
# Set a sentinel first so a missed Ctrl+C cannot return a previous transcript.
read_transcript() {
  # A background clipboard owner must not keep a caller's capture pipe open.
  printf '%s' '__empty_selection__' | xclip -selection clipboard -in >/dev/null
  xdotool mousemove --window "$wid" 240 "${1:-330}" click 1
  xdotool key --clearmodifiers ctrl+a ctrl+c
  sleep .10
  timeout 2 xclip -selection clipboard -out
}
