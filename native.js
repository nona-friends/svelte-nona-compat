import { mount } from './src/index.js'
import Demo from './client/App'
import Live from './client/Live.svelte'

const args = process.argv
const demo = args.includes('--demo')
const trace = args.includes('--trace')
const index = args.indexOf('--server')
const endpoint = index < 0 ? '' : args[index + 1]
if (index >= 0 && (!endpoint || endpoint.startsWith('--') || demo || /[\r\n\0]/.test(endpoint) ||
  Array.from(endpoint).length > 1024)) {
  throw new Error('Choose --demo or --server <Chat UI address>')
}
if (trace && !demo && !/^http:\/\/127\.0\.0\.1:\d+\/fixture$/.test(endpoint)) {
  throw new Error('Trace is available only for the demo or local test server.')
}
// CLI credentials stay out of argv and never accompany a changed server address.
const credentials = endpoint && !trace ? {
  cookie: process.env.NONA_CHAT_COOKIE, token: process.env.NONA_CHAT_TOKEN
} : {}
mount(process.getBuiltinModule('nona:gui'), demo ? Demo : Live, {
  title: demo ? 'Chat UI | Conversation branches' : 'Chat UI  /  Nona',
  width: 940, height: demo ? 510 : 740,
  minWidth: 820, minHeight: demo ? 490 : 640,
  props: ({ chooseFile, chooseFolder, addShortcut }) => ({ endpoint, credentials, testSession: trace, chooseFile, chooseFolder, addShortcut }),
  trace
})
