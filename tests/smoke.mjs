import { _electron as electron } from 'playwright'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { mkdtemp, mkdir, writeFile, readFile, rm, appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const root = await mkdtemp(join(tmpdir(), 'SimpleToDo-smoke-'))
const folder = join(root, 'tasks')
const profile = join(root, 'profile')
const executablePath = resolve(
  'out',
  'SimpleToDo-' + process.platform + '-' + process.arch,
  process.platform === 'darwin'
    ? 'SimpleToDo.app/Contents/MacOS/SimpleToDo'
    : process.platform === 'win32'
      ? 'SimpleToDo.exe'
      : 'SimpleToDo',
)
const open = () =>
  electron.launch({ executablePath, args: ['--user-data-dir=' + profile], timeout: 20000 })
let app, client, page
const errors = []
try {
  await mkdir(folder)
  await mkdir(profile)
  await writeFile(
    join(profile, 'preferences.json'),
    JSON.stringify({ folder, vim: true, firstRun: true }),
  )
  const inbox = join(folder, 'Inbox.md')
  await writeFile(inbox, '# Inbox\n\n- [ ] Yesterday task #customer 📅 2001-01-01\n')
  app = await open()
  page = await app.firstWindow()
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(5000)
  const visible = (text) => page.getByText(text, { exact: true }).first().waitFor()
  await visible('Yesterday task')
  await page.getByRole('button', { name: 'Use default' }).click()
  await page.getByText('Use default').waitFor({ state: 'hidden' })
  const config = await page.evaluate(
    async () => JSON.parse((await window.api.settings()).mcp).mcpServers.simpletodo,
  )
  assert.equal(config.args[1], folder)
  if (process.env.PREVIEW) await page.screenshot({ path: 'out/today.png' })
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+n' : 'Control+n')
  await page.keyboard.type('Draft proposal #product')
  await page.keyboard.press('Enter')
  await visible('Draft proposal')
  await page.keyboard.press('Escape')
  await page.keyboard.press('g')
  await page.keyboard.press('g')
  await page.keyboard.press('x')
  await page.waitForFunction(async () => (await window.api.read()).tasks.some((task) => task.completed))
  await page.keyboard.press('u')
  await page.waitForFunction(async () =>
    (await window.api.read()).tasks.every((task) => !task.completed),
  )
  await page.keyboard.press('Control+r')
  await page.waitForFunction(async () => (await window.api.read()).tasks.some((task) => task.completed))
  await page.keyboard.press('u')
  await visible('Yesterday task')
  await page.keyboard.press('G')
  await page.keyboard.press('a')
  const title = page.getByLabel('Task title', { exact: true })
  await title.waitFor()
  await page.keyboard.type(' dd')
  await page.keyboard.press('Escape')
  assert.equal(await title.inputValue(), 'Draft proposal')
  await page.getByLabel('Task notes', { exact: true }).fill('Notes typed in Insert mode')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter')
  await page.waitForFunction(async () =>
    (await window.api.read()).tasks.some((task) => task.notes === 'Notes typed in Insert mode'),
  )
  await page.keyboard.press('Escape')
  await page.keyboard.press('y')
  await page.keyboard.press('y')
  await page.keyboard.press('p')
  await page.waitForFunction(async () => (await window.api.read()).tasks.length === 3)
  await page.keyboard.press('d')
  await page.keyboard.press('d')
  await page.waitForFunction(async () => (await window.api.read()).trash.length === 1)
  await page.keyboard.press('?')
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await appendFile(inbox, '- [ ] External update 📅 2002-01-01\n')
  await visible('External update')
  client = new Client({ name: 'smoke', version: '1.0.0' })
  await client.connect(new StdioClientTransport({ ...config, env: { ...process.env, ...config.env } }))
  const create = async (title) => {
    const result = await client.callTool({
      name: 'create_task',
      arguments: { title, date: '2003-01-01' },
    })
    assert.ok(!result.isError, JSON.stringify(result.content))
  }
  await create('Task from MCP')
  await visible('Task from MCP')
  if (process.env.PREVIEW) await page.screenshot({ path: 'out/tasks.png' })
  await page.getByRole('button', { name: 'New project', exact: true }).click()
  await page.getByLabel('Project name').fill('Acme')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.getByRole('heading', { name: 'Acme', exact: true }).first().waitFor()
  await page.getByLabel('Add a task', { exact: true }).fill('Send quote #customer tomorrow')
  await page.keyboard.press('Enter')
  await visible('Send quote')
  const projectFile = await readFile(join(folder, 'Acme.md'), 'utf8')
  assert.match(projectFile, /Send quote #customer 📅 /u)
  await page.keyboard.press('Escape')
  const secondProject = 'Something->SomethingElse'
  await page.getByRole('button', { name: 'New project', exact: true }).click()
  await page.getByLabel('Project name').fill('Invalid/Path')
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.getByRole('dialog').getByRole('alert').filter({ hasText: 'Invalid project name' }).waitFor()
  await page.getByLabel('Project name').fill(secondProject)
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.getByRole('heading', { name: secondProject, exact: true }).waitFor()
  const listed = await client.callTool({ name: 'list_projects', arguments: {} })
  assert.deepEqual(listed.structuredContent.projects, ['Inbox', 'Acme', secondProject])
  await page.getByLabel('Add a task', { exact: true }).fill('Check prototype')
  await page.keyboard.press('Enter')
  await visible('Check prototype')
  await page.keyboard.press('Escape')
  const projects = page.getByRole('button', { name: 'Projects', exact: true })
  await projects.click()
  await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor()
  const rows = page.locator('.task-list article')
  assert.deepEqual(await rows.locator('.task-title').allTextContents(), [
    'Send quote',
    'Check prototype',
  ])
  assert.deepEqual(await rows.locator('.task-project').allTextContents(), ['Acme', secondProject])
  await page.getByRole('button', { name: 'Collapse projects' }).click()
  await page.getByRole('button', { name: 'Expand projects' }).waitFor()
  await page.getByRole('checkbox', { name: 'Complete Check prototype' }).click()
  await rows.filter({ hasText: 'Check prototype' }).waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Expand projects' }).click()
  await page.getByRole('button', { name: 'All projects', exact: true }).click()
  await page.locator('.project-tile').first().waitFor()
  await page.keyboard.press('g')
  await page.keyboard.press('p')
  await visible('Send quote')
  assert.equal(await rows.count(), 1)
  if (process.env.PREVIEW) await page.screenshot({ path: 'out/projects.png', scale: 'css' })
  await page.keyboard.press('/')
  await page.locator('input:focus').fill('Send quote')
  await visible('Send quote')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Settings' }).click()
  // Exercise the packaged bridge without depending on GitHub availability in CI.
  await app.evaluate(({ app }) => {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v' + app.getVersion(),
          draft: false,
          prerelease: false,
          assets: [],
        }),
      )
  })
  await page.getByRole('button', { name: 'Check for updates' }).click()
  await visible('You’re up to date.')
  if (process.env.PREVIEW) await page.screenshot({ path: 'out/updates.png', scale: 'css' })
  await page.getByRole('switch').click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('x')
  await page.waitForFunction(async () => !(await window.api.settings()).vim)
  assert.equal(
    (
      await page.evaluate(async () =>
        (await window.api.read()).tasks.find((t) => t.title === 'Send quote'),
      )
    ).completed,
    false,
  )
  await app.close()
  app = null
  await create('Created with window closed')
  await client.close()
  client = null
  assert.match(await readFile(inbox, 'utf8'), /Created with window closed/)
  app = await open()
  page = await app.firstWindow()
  page.setDefaultTimeout(5000)
  await visible('Created with window closed')
  assert.equal(await page.getByText('Send quote', { exact: true }).count(), 0)
  const nextDay = new Date()
  nextDay.setDate(nextDay.getDate() + 1)
  await page.clock.setFixedTime(nextDay)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await visible('Send quote')
  await visible('Draft proposal')
  assert.deepEqual(errors, [])
  console.log('Packaged desktop, keyboard, file watching, MCP and restart passed')
} catch (error) {
  if (page && !page.isClosed())
    console.error(
      await page
        .locator('body')
        .innerText()
        .catch(() => ''),
      errors,
    )
  throw error
} finally {
  await client?.close()
  await app?.close()
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
}
