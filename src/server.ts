import { startMcp } from './mcp'
import { isAbsolute } from 'node:path'
import { statSync } from 'node:fs'
const folder = process.argv[2]
if (!folder || !isAbsolute(folder) || !statSync(folder).isDirectory()) {
  throw new Error('Supply the absolute path of an existing SimpleToDo folder.')
}
startMcp(folder).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
