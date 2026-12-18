import type { Task } from './types'

// Both callers supply active tasks only. Inbox is the unfiled list.
export function isOpenProjectTask(task: Task) {
  return !task.completed && !!task.project && task.project.toLowerCase() !== 'inbox'
}
