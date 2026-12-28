import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { upstreamRead } from "./upstream-read.mjs";

const revision = "d5bc26d235f2f4c887d401201557d997830e82cf";
const remote = "https://raw.githubusercontent.com/huggingface/chat-ui/" + revision + "/";
const pins = {
    "src/lib/types/McpElicitation.ts": "6d38b0fc68b28e3479a30d388b49e78eab7e8ec3d749d64d889ba105cb9395de",
    "src/lib/utils/elicitationDate.ts": "e04aa17c22da0d13d67c1f4b6e878c54935acf7f65aee9e14709ddfb42045a24",
    "src/lib/server/mcp/elicitationSchema.ts": "b928c1bd7483296bf884ca5d760e2e2174e115ef175ddf71c9b9992362e1d967",
    "src/lib/utils/streamReconnect.ts": "f3603392a7d68d71031515045516146c935ff4387e23e0071304c774c1e06264",
    "src/lib/utils/mergeFinalAnswer.ts": "b81c01e8f1c4f06f7cbce318b3d173785d0e9d24f6be4c5e4ced9a266605c317",
    "src/lib/constants/mime.ts": "b3d3012d92c5eca51e449eb2b1262f5a5dafb5ae803143fbf7863339efa9b112",
    "src/lib/utils/generationState.ts": "dbe6baeac4e36b77302fcfe0e4d19bd05ed27c7639e3ee909800f490e092c79c",
    "src/lib/types/MessageUpdate.ts": "e2b0ed59c72a407ea99da7838457309469b185cfd5036223356f07409b93ab99",
    "LICENSE": "79a690466d619ec16e3b05dea75fc591c3f4b767394ffc24389927cf38717f65",
    "src/lib/components/chat/Alternatives.svelte": "675dd7ea058ec71b98fb8d65a9f879f0d938f311b4f19ee3f5a8f5d671ebffed",
    "src/lib/stores/composerDrafts.ts": "9e07843268aac547ea5c6a594bbab82d4f3336dbcab3f8e617efe03b777b6897",
    "src/lib/utils/tree/addSibling.ts": "8a4082a14f9908ff78ccc778b1b261b873f6eaf738cca071e3626d90ee4b6ec6",
    "src/lib/utils/tree/buildSubtree.ts": "c409d30cc37adb89047811abd1f3cb5a55d94fd1aba250b2d982f5a9b0f3ff18",
};

function digest(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}

for (const [path, hash] of Object.entries(pins)) {
    const file = new URL("./upstream/" + path, import.meta.url);
    let cached;
    try {
        cached = await readFile(file);
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    if (cached && digest(cached) === hash) continue;
    const bytes = await upstreamRead(remote + path);
    if (digest(bytes) !== hash) throw new Error("Chat UI SHA-256 mismatch for " + path);
    await mkdir(new URL(".", file), { recursive: true });
    await writeFile(file, bytes);
}
console.log("Verified huggingface/chat-ui " + revision + " (" + Object.keys(pins).length + " files)");
