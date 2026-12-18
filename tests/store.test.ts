import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdtemp, rm, readFile, writeFile, appendFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Store } from '../src/store'
import type { Command, Snapshot } from '../src/types'

async function fixture(t: TestContext) {
  const folder = await mkdtemp(path.join(tmpdir(), 'simpletodo-store-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const store = new Store(folder)
  return {
    store,
    folder,
    file: (name: string) => path.join(folder, name),
    run: async (command: Command, snapshot?: Snapshot) => store.run(command, snapshot?.revision),
  }
}

test('reads manual Markdown without changing it and assigns stable IDs on first edit', async (t) => {
  const { store, file, run } = await fixture(t)
  const initial =
    '# Notes\r\n\r\n- [ ] Call Mom #family 📅 2026-12-18\r\n    Monday or Tuesday?\r\n\r\nA paragraph\r\n\r\n```md\r\n- [ ] Example\r\n```\r\n- [x] Sent email'
  await writeFile(file('Inbox.md'), initial)
  const before = await store.read()
  assert.deepEqual(before.projects, ['Inbox'])
  assert.equal(before.tasks.length, 2)
  const first = before.tasks[0]
  assert.deepEqual(first, {
    id: first.id,
    title: 'Call Mom',
    notes: 'Monday or Tuesday?',
    tags: ['family'],
    date: '2026-12-18',
    completed: false,
    project: 'Inbox',
  })
  assert.equal((await store.read()).tasks[0].id, first.id)
  assert.equal(await readFile(file('Inbox.md'), 'utf8'), initial)

  const after = await run({ type: 'update', id: first.id, patch: { completed: true } }, before)
  assert.equal(after.tasks[0].id, first.id)
  assert.equal(after.tasks[1].id, before.tasks[1].id)
  assert.equal(after.tasks[0].completed, true)
  const text = await readFile(file('Inbox.md'), 'utf8')
  assert.ok(
    text.includes(
      '# Notes\r\n\r\n- [x] Call Mom #family 📅 2026-12-18 <!-- id:' +
        first.id +
        ' -->\r\n    Monday or Tuesday?\r\n\r\nA paragraph\r\n\r\n```md\r\n- [ ] Example\r\n```\r\n',
    ),
  )
  assert.equal((await store.read()).revision, after.revision)
})

test('ordered batch creates can insert before and after another task', async (t) => {
  const { run } = await fixture(t)
  let state = await run({ type: 'create', tasks: [{ title: 'First' }, { title: 'Last' }] })
  const original = state.tasks[0].id
  state = await run(
    { type: 'create', tasks: [{ title: 'Second' }, { title: 'Third' }], anchor: original },
    state,
  )
  assert.deepEqual(
    state.tasks.map((task) => task.title),
    ['First', 'Second', 'Third', 'Last'],
  )
  state = await run(
    { type: 'create', tasks: [{ title: 'Before all' }], anchor: original, before: true },
    state,
  )
  assert.deepEqual(
    state.tasks.map((task) => task.title),
    ['Before all', 'First', 'Second', 'Third', 'Last'],
  )
})

test('task text, notes, tags and dates round trip with metadata escaping', async (t) => {
  const { store, run } = await fixture(t)
  const draft = {
    title: 'Review emoji 📅 2024-01-01 #literal',
    notes: 'Line one\n\n  Nested\n',
    tags: ['product', 'next-step'],
    completed: true,
    date: '2024-02-29',
    project: 'Inbox',
  }
  const state = await run({ type: 'create', tasks: [draft] })
  assert.deepEqual(state.tasks[0], { id: state.tasks[0].id, ...draft })
  assert.deepEqual((await store.read()).tasks, state.tasks)
  await assert.rejects(
    run({ type: 'create', tasks: [{ title: 'Invalid date', date: '2025-02-29' }] }),
    /Date must/,
  )
  await assert.rejects(run({ type: 'create', tasks: [{ title: 'First\nSecond' }] }), /single line/)
})

test('moving, renaming, archive/unarchive, deleting and restoring keep the same identity', async (t) => {
  const { run, file, store } = await fixture(t)
  await run({ type: 'project', name: 'Work' })
  const created = await run({
    type: 'create',
    tasks: [{ title: 'Send report', notes: 'Annual results', tags: ['work'] }],
  })
  const id = created.tasks[0].id
  const moved = await run({ type: 'update', id, patch: { project: 'Work' } }, created)
  assert.equal(moved.tasks[0].project, 'Work')
  assert.equal(moved.tasks[0].id, id)
  const archived = await run({ type: 'archive', name: 'Work' }, moved)
  assert.deepEqual(archived.projects, ['Inbox'])
  assert.deepEqual(archived.archived, ['Work'])
  assert.deepEqual(archived.tasks, [])
  assert.match(await readFile(file('.archive/Work.md'), 'utf8'), /Annual results/)
  const unarchived = await run({ type: 'unarchive', name: 'Work' }, archived)
  assert.equal(unarchived.tasks[0].id, id)
  const deleted = await run({ type: 'delete', id }, unarchived)
  assert.deepEqual(deleted.tasks, [])
  assert.equal(deleted.trash[0].id, id)
  const renamed = await run({ type: 'rename', name: 'Work', to: 'Personal' }, deleted)
  assert.equal(renamed.trash[0].project, 'Personal')
  const restored = await run({ type: 'restore', id }, renamed)
  assert.equal(restored.tasks[0].id, id)
  assert.equal(restored.tasks[0].project, 'Personal')
  assert.deepEqual(restored.trash, [])
  assert.deepEqual(await store.read(), restored)
})

test('undo and redo preserve files and task identity, including manual text', async (t) => {
  const { run, file } = await fixture(t)
  const old = '# Work\n- [ ] Manual checklist\n\nThis paragraph stays.\n'
  await writeFile(file('Work.md'), old)
  const renamed = await run({ type: 'rename', name: 'Work', to: 'Office' })
  const id = renamed.tasks[0].id
  const undone = await run({ type: 'undo' }, renamed)
  assert.equal(await readFile(file('Work.md'), 'utf8'), old)
  assert.equal(undone.tasks[0].id, id)
  const redone = await run({ type: 'redo' }, undone)
  assert.equal(redone.tasks[0].id, id)
  assert.equal(redone.tasks[0].project, 'Office')
})

test('stale revisions and undo conflicts preserve external edits', async (t) => {
  const { store, run, file } = await fixture(t)
  const before = await store.read()
  const after = await run({ type: 'create', tasks: [{ title: 'From app' }] }, before)
  await appendFile(file('Inbox.md'), '- [ ] From another editor\n')
  await assert.rejects(run({ type: 'delete', id: after.tasks[0].id }, after), /changed/)
  const refreshed = await store.read()
  await assert.rejects(run({ type: 'undo' }, refreshed), /changed/)
  assert.deepEqual(
    (await store.read()).tasks.map((task) => task.title),
    ['From app', 'From another editor'],
  )
})

test('undo restores affected files while retaining unrelated external project changes', async (t) => {
  const { file, run, store } = await fixture(t)
  const snapshot = await run({ type: 'create', tasks: [{ title: 'To undo' }] })
  await writeFile(file('External.md'), '# Outside app\n- [ ] Keep me\n')
  assert.notEqual((await store.read()).revision, snapshot.revision)
  assert.deepEqual(
    (await run({ type: 'undo' })).tasks.map((task) => task.title),
    ['Keep me'],
  )
})

test('multiple stores serialize concurrent commands and see the latest disk state', async (t) => {
  const { store, folder } = await fixture(t)
  const second = new Store(folder)
  await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      (index % 2 ? second : store).run({ type: 'create', tasks: [{ title: 'Task ' + index }] }),
    ),
  )
  const state = await store.read()
  assert.equal(state.tasks.length, 12)
  assert.equal(new Set(state.tasks.map((task) => task.id)).size, 12)
})

test('project names cannot escape folder or collide case insensitively', async (t) => {
  const { run } = await fixture(t)
  for (const name of [
    '../Elsewhere',
    'foo/bar',
    'foo\\bar',
    '.trash',
    'NUL',
    'COM1.txt',
    'AUX',
    'Bad*Name',
    'Bad?',
    'inbox',
  ]) {
    await assert.rejects(run({ type: 'project', name }))
  }
  await run({ type: 'project', name: 'Work' })
  await assert.rejects(run({ type: 'project', name: 'work' }), /already exists/)
  await assert.rejects(run({ type: 'archive', name: 'Inbox' }), /cannot be archived/)
})

test('a symlink masquerading as a project cannot overwrite its destination', async (t) => {
  const { run, file } = await fixture(t)
  const target = file('outside.txt')
  await writeFile(target, 'outside')
  try {
    await symlink(target, file('Inbox.md'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('Symlinks are not enabled on this filesystem')
      return
    }
    throw error
  }
  await assert.rejects(run({ type: 'create', tasks: [{ title: 'No escape' }] }))
  assert.equal(await readFile(target, 'utf8'), 'outside')
})

test('arrow projects coexist with literal percent names across reload, archive and rename', async (t) => {
  const { folder, file, run } = await fixture(t)
  const project = 'Something->SomethingElse'
  const literal = 'Something-%3ESomethingElse'
  await writeFile(file(literal + '.md'), '- [ ] Existing task\n')
  await run({ type: 'project', name: project })
  await run({ type: 'create', tasks: [{ project, title: 'Second task' }] })
  const reopened = await new Store(folder).read()
  assert.deepEqual(new Set(reopened.projects), new Set(['Inbox', literal, project]))
  assert.equal(reopened.tasks.find((t) => t.title === 'Second task')?.project, project)
  assert.equal((await run({ type: 'archive', name: project })).archived[0], project)
  await run({ type: 'unarchive', name: project })
  const renamed = await run({ type: 'rename', name: project, to: '50% <-> %3E' })
  assert.equal(renamed.tasks.find((t) => t.title === 'Second task')?.project, '50% <-> %3E')
  assert.equal(await readFile(file(literal + '.md'), 'utf8'), '- [ ] Existing task\n')
})
