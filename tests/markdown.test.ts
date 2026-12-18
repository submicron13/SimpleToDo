import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTasks, serializeTask, updatedBlock, replaceBlock } from '../src/markdown'
import type { Task } from '../src/types'

const read = (source: string) => parseTasks('Product.md', 'Product', source, new Set())
test('title literals, Unicode tags, leap dates and multiline notes round-trip', () => {
  const task: Task = {
    id: 'test-id',
    project: 'Product',
    title: 'Review #42 📅 2024-02-29',
    notes: '- link one\n\n- link two',
    tags: ['产品', 'r-d'],
    completed: false,
    date: '2028-02-29',
  }
  assert.deepEqual(
    read(serializeTask(task, '\r\n')).map((block) => block.task),
    [task],
  )
})
test('front matter and code samples stay untouched when completing an imported checkbox', () => {
  const prefix = '---\r\n- [ ] metadata\r\n---\r\n~~~md\r\n- [ ] sample\r\n~~~\r\n'
  const source = prefix + '- [ ] Real task\r\n  handwritten note\r\n\r\nEnd.'
  const blocks = read(source)
  assert.equal(blocks.length, 1)
  const [block] = blocks
  const next = replaceBlock(
    source,
    block,
    updatedBlock(source, block, { ...block.task, completed: true }),
  )
  assert.equal(
    next,
    prefix + '- [x] Real task <!-- id:' + block.task.id + ' -->\r\n  handwritten note\r\n\r\nEnd.',
  )
})
test('identical manual lines get distinct repeatable IDs', () => {
  const source = '- [ ] Call back\n- [ ] Call back'
  const ids = read(source).map((b) => b.task.id)
  assert.equal(new Set(ids).size, 2)
  assert.deepEqual(
    read(source).map((b) => b.task.id),
    ids,
  )
})
