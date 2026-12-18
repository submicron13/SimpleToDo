import type { Task } from '../src/types'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer } from '../src/mcp.js'

type Structured = Record<string, any>

function structured(result: unknown): Structured {
  const candidate = result as { structuredContent?: unknown }
  assert.ok(candidate.structuredContent && typeof candidate.structuredContent === 'object')
  return candidate.structuredContent as Structured
}

test('MCP exposes structured task/project operations over an in-memory transport', async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'simpletodo-mcp-'))
  const server = createMcpServer(folder)
  const client = new Client({ name: 'simpletodo-test-client', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()

  try {
    await server.connect(serverTransport)
    await client.connect(clientTransport)

    const tools = await client.listTools()
    const names = tools.tools.map((tool) => tool.name)
    for (const name of [
      'list_projects',
      'create_project',
      'rename_project',
      'archive_project',
      'restore_project',
      'list_tags',
      'list_tasks',
      'search_tasks',
      'get_task',
      'create_task',
      'create_tasks',
      'update_task',
      'complete_task',
      'delete_task',
      'restore_task',
      'undo',
      'redo',
    ])
      assert.ok(names.includes(name), `missing tool ${name}`)

    const createdProject = await client.callTool({ name: 'create_project', arguments: { name: 'Acme' } })
    const projectData = structured(createdProject)
    assert.deepEqual(projectData.project, 'Acme')
    assert.equal(projectData.snapshot, undefined)

    const created = await client.callTool({
      name: 'create_task',
      arguments: { title: 'Send revised quote', project: 'Acme', tags: ['customer'] },
    })
    const createdData = structured(created)
    const task = createdData.tasks.find((candidate: any) => candidate.title === 'Send revised quote')
    assert.ok(task)

    const listed = await client.callTool({ name: 'list_tasks', arguments: { project: 'Acme' } })
    assert.equal(structured(listed).tasks[0].id, task.id)

    const searched = await client.callTool({
      name: 'search_tasks',
      arguments: { query: 'revised quote' },
    })
    assert.equal(structured(searched).tasks[0].id, task.id)

    const completed = await client.callTool({ name: 'complete_task', arguments: { id: task.id } })
    assert.equal(structured(completed).tasks[0].completed, true)

    const active = await client.callTool({ name: 'list_tasks', arguments: { project: 'Acme' } })
    assert.deepEqual(structured(active).tasks, [])
    const done = await client.callTool({
      name: 'list_tasks',
      arguments: { project: 'Acme', completed: true },
    })
    assert.equal(structured(done).tasks[0].id, task.id)
  } finally {
    await client.close().catch(() => undefined)
    await server.close().catch(() => undefined)
    await rm(folder, { recursive: true, force: true })
  }
})

test('email batches, stale revisions and recovery share the desktop task store', async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'simpletodo-mail-'))
  const server = createMcpServer(folder)
  const client = new Client({ name: 'mail-test', version: '1' })
  const [toClient, toServer] = InMemoryTransport.createLinkedPair()
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    structured(await client.callTool({ name, arguments: args }))
  try {
    await server.connect(toServer)
    await client.connect(toClient)
    const initial = await call('create_project', { name: 'Research' })
    const batch = await call('create_tasks', {
      revision: initial.revision,
      tasks: [
        { title: 'Compare sensors', project: 'Research', date: '2001-12-01', tags: ['rnd'] },
        { title: 'Confirm owner' },
      ],
    })
    assert.equal(batch.tasks.length, 2)
    const inbox = await call('list_tasks', { view: 'inbox' })
    assert.deepEqual(
      inbox.tasks.map((t: Task) => t.title),
      ['Confirm owner'],
    )
    const summary = async () =>
      (await call('list_tasks', { view: 'projects' })).tasks.map((t: Task) => t.title)
    assert.deepEqual(await summary(), ['Compare sensors'])
    const today = await call('list_tasks', { view: 'today' })
    const id = today.tasks[0].id
    assert.deepEqual(today.carriedOver, [id])
    assert.equal((await call('delete_task', { id, revision: initial.revision })).error.code, 'CONFLICT')
    assert.equal((await call('get_task', { id })).task.title, 'Compare sensors')
    await call('update_task', { id, patch: { notes: 'Review on Friday' } })
    await call('delete_task', { id })
    assert.deepEqual(await summary(), [])
    assert.equal((await call('list_tasks', { view: 'trash' })).tasks[0].id, id)
    await call('restore_task', { id })
    assert.equal((await call('get_task', { id })).task.notes, 'Review on Friday')
    await call('rename_project', { name: 'Research', to: 'Lab' })
    await call('archive_project', { name: 'Lab' })
    assert.deepEqual(await summary(), [])
    assert.deepEqual((await call('list_projects')).archived, ['Lab'])
    await call('undo')
    assert.equal((await call('get_task', { id })).task.project, 'Lab')
    await call('redo')
    await call('restore_project', { name: 'Lab' })
    assert.deepEqual((await call('list_tags')).tags, ['rnd'])
    await call('create_tasks', {
      tasks: [
        { title: 'Unscheduled', project: 'Lab' },
        { title: 'Future', project: 'Lab', date: '2099-01-01' },
        { title: 'Done', project: 'Lab', completed: true },
      ],
    })
    assert.deepEqual(await summary(), ['Compare sensors', 'Unscheduled', 'Future'])
  } finally {
    await client.close()
    await server.close()
    await rm(folder, { recursive: true, force: true })
  }
})
