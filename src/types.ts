export type Task = {
  id: string
  title: string
  notes: string
  tags: string[]
  date: string | null
  completed: boolean
  project: string
}
export type Draft = Pick<Task, 'title'> & Partial<Omit<Task, 'id' | 'title'>>
export type Snapshot = {
  projects: string[]
  archived: string[]
  tasks: Task[]
  trash: Task[]
  revision: string
}
export type Command =
  | { type: 'create'; tasks: Draft[]; anchor?: string; before?: boolean }
  | { type: 'update'; id: string; patch: Partial<Draft> }
  | { type: 'delete' | 'restore'; id: string }
  | { type: 'project' | 'archive' | 'unarchive'; name: string }
  | { type: 'rename'; name: string; to: string }
  | { type: 'undo' | 'redo' }
export type Settings = { version: string; folder: string; vim: boolean; mcp: string; firstRun: boolean }
export type UpdateResult = 'current' | 'unpublished' | 'unavailable' | 'failed' | { version: string }
export interface Bridge {
  checkUpdate(): Promise<UpdateResult>
  downloadUpdate(): Promise<boolean>
  read(): Promise<Snapshot>
  run(command: Command, revision: string): Promise<Snapshot>
  settings(): Promise<Settings>
  configure(action: 'folder' | 'accept' | 'vim'): Promise<Settings>
  subscribe(callback: () => void): () => void
}
declare global {
  interface Window {
    api: Bridge
  }
}
