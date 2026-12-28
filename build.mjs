import { bundle } from './src/build.mjs'
import { writeFile } from 'node:fs/promises'

for (const [entry, output] of [['probe.js', 'probe'], ['native.js', 'client']]) {
  const result = await bundle(entry, 'out/' + output + '.js', {
    '$lib/types/MessageUpdate': './client/upstream/src/lib/types/MessageUpdate.ts',
    '$lib/types/McpElicitation': './client/upstream/src/lib/types/McpElicitation.ts',
    '~icons/carbon/chevron-left': './client/Previous.svelte',
    '~icons/carbon/chevron-right': './client/Next.svelte',
    uuid: './client/session-id.js'
  }, { nativeModule: output === 'client' })
  await writeFile('out/' + output + '.json', JSON.stringify(result.metafile, null, 2))
}
