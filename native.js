import { mount } from './src/index.js'
import App from './client/App'

mount(process.getBuiltinModule('nona:gui'), App, {
  title: 'Chat UI | Conversation branches',
  width: 940,
  height: 510,
  minWidth: 800,
  minHeight: 490,
  trace: process.argv.includes('--trace')
})
