# Hugging Face Chat UI branch editor

This offline port uses the [Chat UI source at d5bc26d](https://github.com/huggingface/chat-ui/tree/d5bc26d235f2f4c887d401201557d997830e82cf).
Two sample conversations each contain a follow-up question with several possible
answers. You can switch answers, compose an alternative, change conversations
and return to the selected answer and draft.

## Build inputs

Run these commands from the repository root.

```sh
npm ci
npm run prepare:client
npm test
```

`fetch.mjs` verifies each file against a pinned SHA-256 digest and stores
the original bytes under `client/upstream/`. Repeating the preparation step
with an intact cache requires no network. The download includes Chat UI's
[Apache 2.0 license](https://github.com/huggingface/chat-ui/blob/d5bc26d235f2f4c887d401201557d997830e82cf/LICENSE).
Include that license with any distributed bundle containing the upstream code.

| Upstream file under `src/lib/` | Responsibility |
| --- | --- |
| `components/chat/Alternatives.svelte` | Computes the selected index and renders the counter and previous/next controls. |
| `utils/tree/buildSubtree.ts` | Resolves the ancestor chain for the active reply. |
| `utils/tree/addSibling.ts` | Appends an alternative and updates the parent message's children. |
| `stores/composerDrafts.ts` | Saves a draft on leaving a conversation and retrieves it on return. |

`App.svelte` supplies the sample messages and native layout. The build maps
the two Carbon chevrons to local text components. The offline adapter
`session-id.js` supplies unique keys within the running process in place
of the upstream UUID dependency. Those keys are unsuitable for sharing
or persisting conversations.

## Try the native editor

1. In **Lisbon trip**, choose **Next** to see the tile museum suggestion.
2. Enter `Walk to the market.` and switch to **Team lunch**. The second
   conversation has its own empty draft.
3. Return to **Lisbon trip**. The selection and draft should both be restored.
4. Choose **Save as branch**. The new reply becomes alternative 4 of 4.
   Choose **Previous** to see the picnic suggestion and **Next** to return.
5. **Copy reply** places the selected text in the editor. **Clear draft**
   discards only the draft.

The editor accepts a single line of up to 72 UTF-16 code units. It stores
everything in memory. There is no model connection, sign-in, server sync,
file upload or full SvelteKit page in this example.
