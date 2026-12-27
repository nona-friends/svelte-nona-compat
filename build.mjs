import { bundle } from './src/build.mjs'
import { writeFile } from 'node:fs/promises'

for (const [entry, output] of [['probe.js', 'probe'], ['native.js', 'client']]) {
  const result = await bundle(entry, 'out/' + output + '.js', {
    '~icons/carbon/chevron-left': './client/Previous.svelte',
    '~icons/carbon/chevron-right': './client/Next.svelte',
    uuid: './client/session-id.js'
  })
  await writeFile('out/' + output + '.json', JSON.stringify(result.metafile, null, 2))
}
