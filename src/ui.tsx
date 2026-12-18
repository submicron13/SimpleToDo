import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import {
  Archive,
  ArchiveRestore,
  Download,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  ClipboardCopy,
  Clock3,
  Folder,
  FolderOpen,
  FolderPlus,
  Hash,
  Inbox,
  Keyboard,
  ListTodo,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings2,
  Sun,
  Tag,
  Trash2,
  X,
} from 'lucide-react'
import '@fontsource-variable/inter'
import './ui.css'
import { isOpenProjectTask } from './projectTasks'
import type { Command, Draft, Settings, Snapshot, Task } from './types'

type View =
  | { type: 'today' }
  | { type: 'inbox' }
  | { type: 'projects' }
  | { type: 'overview' }
  | { type: 'archive' }
  | { type: 'trash' }
  | { type: 'search' }
  | { type: 'project'; name: string }
  | { type: 'tag'; name: string }
type Modal = { type: 'settings' } | { type: 'help' } | { type: 'project'; original?: string }
type Group = { title?: string; tasks: Task[]; kind?: 'overdue' | 'completed' }
const EMPTY: Snapshot = {
  projects: [],
  archived: [],
  tasks: [],
  trash: [],
  revision: '',
}
const localDate = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const tomorrow = () => {
  const date = new Date()
  date.setDate(date.getDate() + 1)
  return localDate(date)
}
const prettyDate = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })
const projectName = (task: Task) => task.project || 'Inbox'
const isInbox = (name: string) => !name || name.toLowerCase() === 'inbox'
const sameView = (a: View, b: View) =>
  a.type === b.type && (!('name' in a) || ('name' in b && a.name === b.name))
const modifier = /Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl'
const SHORTCUTS = [
  ['j / k', 'Move down / up'],
  ['gg / G', 'Jump to first / last task'],
  ['h / l', 'Focus sidebar / task list'],
  ['Enter', 'Open view or task details'],
  ['o / O', 'Add a task below / above'],
  ['i / a', 'Edit title from start / end'],
  ['x / Space', 'Toggle completion'],
  ['dd', 'Delete task'],
  ['yy / p', 'Copy / paste task'],
  ['u / Ctrl+R', 'Undo / redo'],
  [`/ / ${modifier}+K`, 'Search'],
  ['gt / gi / gp', 'Today / Inbox / Projects'],
  [`${modifier}+N`, 'Quick capture'],
  ['?', 'Keyboard shortcuts'],
  ['Esc', 'Return to normal mode'],
]

function parseCapture(
  raw: string,
  defaults: { project: string; date: string | null },
  projects: string[],
): Draft {
  let title = raw.trim()
  let project = defaults.project
  let date = defaults.date
  const tags: string[] = []
  const escapes = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  for (const name of [...projects, 'Inbox'].sort((a, b) => b.length - a.length)) {
    const pattern = new RegExp(`(^|\\s)@(?:"${escapes(name)}"|${escapes(name)})(?=\\s|$)`, 'ig')
    title = title.replace(pattern, (_, leading) => {
      project = name
      return leading
    })
  }
  title = title.replace(/(^|\s)#([\p{L}\p{N}_-]+)(?=\s|$)/gu, (_, leading, tag: string) => {
    if (!tags.includes(tag)) tags.push(tag)
    return leading
  })
  title = title.replace(
    /(^|\s)(today|tomorrow|\d{4}-\d{2}-\d{2})(?=\s|$)/gi,
    (match, leading, token: string) => {
      const lower = token.toLowerCase()
      const candidate = lower === 'today' ? localDate() : lower === 'tomorrow' ? tomorrow() : token
      const parsed = new Date(`${candidate}T12:00:00`)
      if (Number.isNaN(parsed.getTime()) || localDate(parsed) !== candidate) return match
      date = candidate
      return leading
    },
  )
  return { title: title.replace(/\s+/g, ' ').trim(), project, date, tags }
}

function useUpdater() {
  const [message, setMessage] = useState('Check GitHub for a newer version.')
  const [busy, setBusy] = useState(false)
  const [available, setAvailable] = useState('')
  async function update() {
    if (busy) return
    setBusy(true)
    setMessage(available ? 'Downloading and verifying the ZIP…' : 'Checking GitHub…')
    try {
      if (available) {
        if (!(await window.api.downloadUpdate())) throw Error()
        setAvailable('')
        setMessage(
          'Verified v' +
            available +
            ' in Downloads. Quit SimpleToDo, extract the ZIP and replace the app in its original location.',
        )
      } else {
        const result = await window.api.checkUpdate()
        if (typeof result === 'object') {
          setAvailable(result.version)
          setMessage('Version ' + result.version + ' is available for this computer.')
        } else {
          setMessage(
            {
              current: 'You’re up to date.',
              unpublished: 'No stable releases have been published yet.',
              unavailable: 'No update package is available for this computer.',
              failed: 'Couldn’t check GitHub. Try again later.',
            }[result],
          )
        }
      }
    } catch {
      setMessage(
        available
          ? 'Download or verification failed. Try again.'
          : 'Couldn’t check GitHub. Try again later.',
      )
    } finally {
      setBusy(false)
    }
  }
  return { busy, message, available, update }
}

function App() {
  const updater = useUpdater()
  const [savingVim, setSavingVim] = useState(false)
  const [snapshot, setSnapshot] = useState<Snapshot>(EMPTY)
  const [loaded, setLoaded] = useState(false)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [view, setView] = useState<View>({ type: 'today' })
  const [today, setToday] = useState(localDate())
  const [selected, setSelected] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [titleFocus, setTitleFocus] = useState<{
    id: string
    end: boolean
    key: number
  } | null>(null)
  const [showCompleted, setShowCompleted] = useState(false)
  const [projectsOpen, setProjectsOpen] = useState(true)
  const [tagsOpen, setTagsOpen] = useState(true)
  const [query, setQuery] = useState('')
  const [capture, setCapture] = useState('')
  const [captureAnchor, setCaptureAnchor] = useState<{
    id: string
    before: boolean
  } | null>(null)
  const [showCapture, setShowCapture] = useState(false)
  const [focusRequest, setFocusRequest] = useState<{
    field: 'search' | 'capture'
    serial: number
  } | null>(null)
  const [focused, setFocused] = useState(false)
  const [inputMode, setInputMode] = useState(false)
  const [sidebarFocus, setSidebarFocus] = useState(false)
  const [modal, setModal] = useState<Modal | null>(null)
  const [projectError, setProjectError] = useState('')
  const [projectInput, setProjectInput] = useState('')
  const [projectMenu, setProjectMenu] = useState(false)
  const [pending, setPending] = useState('')
  const [notice, setNotice] = useState('')
  const [copied, setCopied] = useState<Task | null>(null)
  const captureRef = useRef<HTMLInputElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const modalRef = useRef<HTMLInputElement>(null)
  const pendingTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const noticeTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const currentSnapshot = useRef<Snapshot>(EMPTY)
  const commandChain = useRef<Promise<unknown>>(Promise.resolve())
  const readVersion = useRef(0)
  const rowRefs = useRef(new Map<string, HTMLElement>())
  const sidebarRef = useRef<HTMLElement>(null)

  function inform(message: string) {
    setNotice(message)
    clearTimeout(noticeTimeout.current)
    noticeTimeout.current = setTimeout(() => setNotice(''), 3500)
  }
  function receive(next: Snapshot) {
    readVersion.current += 1
    currentSnapshot.current = next
    setSnapshot(next)
    setLoaded(true)
  }
  async function refresh() {
    const version = readVersion.current
    try {
      const next = await window.api.read()
      if (version === readVersion.current) receive(next)
    } catch (error) {
      inform(error instanceof Error ? error.message : String(error))
    }
  }
  function run(command: Command, expected?: Partial<Task>): Promise<Snapshot | null> {
    const next = commandChain.current.then(async () => {
      try {
        if (expected && command.type === 'update') {
          const latest = currentSnapshot.current.tasks.find((task) => task.id === command.id)
          if (
            !latest ||
            Object.entries(expected).some(
              ([key, value]) => JSON.stringify(latest[key as keyof Task]) !== JSON.stringify(value),
            )
          ) {
            inform('Task changed on disk. Your draft is preserved. Review before saving again.')
            return null
          }
        }
        const result = await window.api.run(command, currentSnapshot.current.revision)
        receive(result)
        return result
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (command.type === 'project' || command.type === 'rename') {
          setProjectError(message.replace(/^Error invoking remote method 'run': Error: /, ''))
        } else inform(message)
        await refresh()
        return null
      }
    })
    commandChain.current = next
    return next
  }
  async function configure(action: 'folder' | 'accept' | 'vim') {
    // Apply the keyboard mode in the click event, before disk I/O or the next keypress.
    if (action === 'vim' && settings) {
      setSavingVim(true)
      setVimPending('')
      setSidebarFocus(false)
      setSettings({ ...settings, vim: !settings.vim })
    }
    try {
      const updated = await window.api.configure(action)
      setSettings(updated)
      if (action === 'folder' && updated.folder !== settings?.folder) {
        setCapture('')
        setCopied(null)
        setQuery('')
        go({ type: 'today' })
      }
      if (action === 'folder' || action === 'accept') await refresh()
    } catch (error) {
      if (action === 'vim') setSettings(settings)
      inform(error instanceof Error ? error.message : String(error))
    } finally {
      if (action === 'vim') setSavingVim(false)
    }
  }
  useEffect(() => {
    refresh()
    window.api
      .settings()
      .then(setSettings)
      .catch((error) => inform(String(error)))
    const unsubscribe = window.api.subscribe(() => {
      commandChain.current.then(refresh)
    })
    const interval = setInterval(() => setToday(localDate()), 30000)
    const onFocus = () => setToday(localDate())
    window.addEventListener('focus', onFocus)
    return () => {
      unsubscribe()
      clearInterval(interval)
      clearTimeout(pendingTimeout.current)
      clearTimeout(noticeTimeout.current)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  const projects = snapshot.projects.filter((name) => !isInbox(name))
  const activeTasks = useMemo(
    () => snapshot.tasks.filter((task) => !snapshot.archived.includes(task.project)),
    [snapshot],
  )
  const tags = useMemo(
    () => [...new Set(activeTasks.flatMap((task) => task.tags))].sort((a, b) => a.localeCompare(b)),
    [activeTasks],
  )
  const todayTasks = activeTasks.filter((task) => task.date && task.date <= today && !task.completed)
  const viewTitle =
    view.type === 'project'
      ? view.name
      : view.type === 'tag'
        ? '#' + view.name
        : {
            today: 'Today',
            inbox: 'Inbox',
            overview: 'Projects',
            projects: 'All projects',
            search: 'Search',
            archive: 'Archive',
            trash: 'Trash',
          }[view.type]
  const anchoredTask = captureAnchor && snapshot.tasks.find((task) => task.id === captureAnchor.id)
  const captureDefaults = {
    project: anchoredTask ? projectName(anchoredTask) : view.type === 'project' ? view.name : 'Inbox',
    date: view.type === 'today' ? today : anchoredTask ? anchoredTask.date : null,
  }
  const parsedCapture = parseCapture(capture, captureDefaults, projects)
  if (view.type === 'tag' && !parsedCapture.tags?.includes(view.name))
    parsedCapture.tags = [view.name, ...(parsedCapture.tags || [])]

  const matchingTasks = useMemo(() => {
    switch (view.type) {
      case 'today':
        return activeTasks.filter(
          (task) => task.date && (task.date === today || (task.date < today && !task.completed)),
        )
      case 'inbox':
        return activeTasks.filter((task) => isInbox(task.project))
      case 'overview':
        return activeTasks.filter(isOpenProjectTask)
      case 'project':
        return snapshot.tasks.filter((task) => projectName(task) === view.name)
      case 'tag':
        return activeTasks.filter((task) => task.tags.includes(view.name))
      case 'search': {
        const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
        return snapshot.tasks.filter((task) =>
          words.every((word) =>
            `${task.title} ${task.notes} ${task.project} ${task.tags.join(' ')} ${task.date || ''}`
              .toLowerCase()
              .includes(word),
          ),
        )
      }
      case 'trash':
        return snapshot.trash
      default:
        return []
    }
  }, [view, activeTasks, snapshot.tasks, snapshot.trash, query, today])
  const completed = matchingTasks.filter((task) => task.completed)
  const incomplete = matchingTasks.filter((task) => !task.completed)
  const groups: Group[] =
    view.type === 'trash'
      ? [{ tasks: matchingTasks }]
      : view.type === 'today'
        ? [
            {
              title: 'Carryover',
              tasks: incomplete.filter((t) => t.date && t.date < today),
              kind: 'overdue',
            },
            {
              title: 'Today',
              tasks: incomplete.filter((t) => t.date === today),
            },
          ]
        : [{ tasks: incomplete }]
  if (view.type !== 'trash' && completed.length)
    groups.push({
      title: 'Completed',
      kind: 'completed',
      tasks: showCompleted ? completed : [],
    })
  const visible = groups.flatMap((group) => group.tasks)
  const active = visible.find((task) => task.id === selected)
  const canCapture =
    ['today', 'inbox', 'project', 'tag', 'search'].includes(view.type) &&
    !(view.type === 'project' && snapshot.archived.includes(view.name))
  const isArchiveProject = view.type === 'project' && snapshot.archived.includes(view.name)

  const previousIndex = useRef(0)
  useEffect(() => {
    const index = visible.findIndex((task) => task.id === selected)
    if (index >= 0) previousIndex.current = index
    else {
      const nearest = selected ? Math.min(previousIndex.current, visible.length - 1) : 0
      setSelected(visible[nearest]?.id ?? null)
    }
    if (expanded && !visible.some((task) => task.id === expanded)) setExpanded(null)
  }, [snapshot, view, query, showCompleted, today, selected, expanded])
  useLayoutEffect(() => {
    if (focusRequest?.field === 'search') searchRef.current?.focus()
    if (focusRequest?.field === 'capture') captureRef.current?.focus()
  }, [focusRequest])
  function go(next: View) {
    setSidebarFocus(false)
    setView(next)
    setSelected(null)
    setExpanded(null)
    setTitleFocus(null)
    setShowCompleted(false)
    setProjectMenu(false)
    setCaptureAnchor(null)
    setShowCapture(false)
    if (next.type === 'search') {
      searchRef.current?.focus()
      setFocusRequest({ field: 'search', serial: Date.now() })
    }
  }
  function select(id: string | null, scroll = true) {
    setSidebarFocus(false)
    setSelected(id)
    if (scroll && id) setTimeout(() => rowRefs.current.get(id)?.scrollIntoView({ block: 'nearest' }), 0)
  }
  function expand(task: Task, value?: boolean) {
    select(task.id, false)
    setExpanded(value === undefined ? (expanded === task.id ? null : task.id) : value ? task.id : null)
  }
  function startEdit(task: Task, end: boolean) {
    flushSync(() => {
      select(task.id, false)
      setExpanded(task.id)
      setTitleFocus({ id: task.id, end, key: Date.now() })
    })
  }
  function startCapture(anchor?: { id: string; before: boolean }) {
    if (!canCapture) go({ type: 'inbox' })
    setSidebarFocus(false)
    setCaptureAnchor(anchor || null)
    setShowCapture(true)
    if (canCapture && !anchor && !captureAnchor) captureRef.current?.focus()
    setFocusRequest({ field: 'capture', serial: Date.now() })
  }
  async function submitCapture(event: React.FormEvent) {
    event.preventDefault()
    if (!parsedCapture.title) return
    const previousIds = new Set(currentSnapshot.current.tasks.map((task) => task.id))
    const anchorAvailable =
      captureAnchor && anchoredTask && projectName(anchoredTask) === parsedCapture.project
    const result = await run({
      type: 'create',
      tasks: [parsedCapture],
      ...(anchorAvailable ? { anchor: captureAnchor.id, before: captureAnchor.before } : {}),
    })
    if (!result) return
    const newTask = result.tasks.find((item) => !previousIds.has(item.id))
    setCapture('')
    setCaptureAnchor(null)
    setShowCapture(!captureAnchor)
    if (captureAnchor) captureRef.current?.blur()
    else captureRef.current?.focus()
    if (newTask) {
      select(newTask.id)
      setExpanded(null)
    }
    inform('Task added')
  }
  function changeTask(task: Task, patch: Partial<Draft>, expected?: Partial<Task>) {
    return run({ type: 'update', id: task.id, patch }, expected)
  }
  function toggleTask(task: Task) {
    changeTask(task, { completed: !task.completed })
  }
  function deleteTask(task: Task) {
    run({ type: 'delete', id: task.id }).then((result) => {
      if (result) inform('Task moved to Trash')
    })
  }
  function restoreTask(task: Task) {
    run({ type: 'restore', id: task.id }).then((result) => {
      if (result) inform('Task restored')
    })
  }
  function openProject(original?: string) {
    setProjectError('')
    setProjectInput(original || '')
    setModal({ type: 'project', original })
    setProjectMenu(false)
    setTimeout(() => modalRef.current?.focus(), 0)
  }
  async function saveProject(event: React.FormEvent) {
    event.preventDefault()
    if (modal?.type !== 'project' || !projectInput.trim()) return
    const name = projectInput.trim()
    if (name === modal.original) {
      setModal(null)
      return
    }
    const result = await run(
      modal.original ? { type: 'rename', name: modal.original, to: name } : { type: 'project', name },
    )
    if (result) {
      setModal(null)
      go({ type: 'project', name })
    }
  }
  function setVimPending(value: string) {
    clearTimeout(pendingTimeout.current)
    setPending(value)
    if (value) pendingTimeout.current = setTimeout(() => setPending(''), 800)
  }
  useLayoutEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === 'Process') return
      const target = event.target as HTMLElement | null
      const typing = !!target?.closest('input,textarea,select,[contenteditable="true"]')
      const mod = event.metaKey || event.ctrlKey
      const key = event.key
      if (key === 'Escape') {
        if (modal) {
          event.preventDefault()
          setModal(null)
          return
        }
        if (projectMenu) {
          event.preventDefault()
          setProjectMenu(false)
          return
        }
        if (typing) {
          event.preventDefault()
          target?.blur()
          setVimPending('')
          if (target === captureRef.current) {
            setCapture('')
            setCaptureAnchor(null)
            setShowCapture(false)
          }
          return
        }
        if (pending) {
          setVimPending('')
          return
        }
        setExpanded(null)
        return
      }
      if (typing || modal) return
      if (mod && key.toLowerCase() === 'n') {
        event.preventDefault()
        flushSync(() => startCapture())
        return
      }
      if (mod && key.toLowerCase() === 'k') {
        event.preventDefault()
        flushSync(() => go({ type: 'search' }))
        return
      }
      if (
        key === ' ' &&
        active &&
        !mod &&
        !sidebarFocus &&
        !target?.closest('button') &&
        view.type !== 'trash'
      ) {
        event.preventDefault()
        toggleTask(active)
        return
      }
      if (settings?.vim === false || event.altKey || event.metaKey) return
      if (event.ctrlKey) {
        if (key.toLowerCase() === 'r') {
          event.preventDefault()
          run({ type: 'redo' })
        }
        return
      }
      if (key === 'h') {
        setVimPending('')
        event.preventDefault()
        setSidebarFocus(true)
        const selectedNav = sidebarRef.current?.querySelector<HTMLButtonElement>(
          '.nav-item.active, .search-button.active, .projects-heading.active',
        )
        ;(selectedNav || sidebarRef.current?.querySelector<HTMLButtonElement>('.nav-item'))?.focus()
        return
      }
      if (sidebarFocus) {
        const navButtons = Array.from(
          sidebarRef.current?.querySelectorAll<HTMLButtonElement>(
            '.nav-item, .search-button, .projects-heading',
          ) || [],
        )
        const index = navButtons.indexOf(target as HTMLButtonElement)
        if (key === 'j' || key === 'k' || key === 'ArrowDown' || key === 'ArrowUp') {
          event.preventDefault()
          const offset = key === 'j' || key === 'ArrowDown' ? 1 : -1
          navButtons[Math.max(0, Math.min(navButtons.length - 1, index + offset))]?.focus()
          return
        }
        if (key === 'Enter' || key === 'l' || key === ' ') {
          event.preventDefault()
          if (key !== 'l') (target as HTMLButtonElement)?.click()
          target?.blur()
          setSidebarFocus(false)
          return
        }
        if (!['g', '/', '?'].includes(key) && pending !== 'g') return
      }

      if (pending) {
        setVimPending('')
        if (pending === 'g' && key === 'g') {
          event.preventDefault()
          select(visible[0]?.id ?? null)
          return
        }
        if (pending === 'g' && key === 't') {
          event.preventDefault()
          go({ type: 'today' })
          return
        }
        if (pending === 'g' && key === 'i') {
          event.preventDefault()
          go({ type: 'inbox' })
          return
        }
        if (pending === 'g' && key === 'p') {
          event.preventDefault()
          go({ type: 'overview' })
          return
        }
        if (pending === 'd' && key === 'd' && active && view.type !== 'trash') {
          event.preventDefault()
          deleteTask(active)
          return
        }
        if (pending === 'y' && key === 'y' && active) {
          event.preventDefault()
          setCopied(active)
          inform('Task copied')
          return
        }
      }
      const index = visible.findIndex((task) => task.id === selected)
      if ('gdy'.includes(key) && key.length === 1) {
        event.preventDefault()
        setVimPending(key)
        return
      }
      switch (key) {
        case 'j':
        case 'k':
        case 'ArrowDown':
        case 'ArrowUp': {
          event.preventDefault()
          const offset = key === 'j' || key === 'ArrowDown' ? 1 : -1
          select(visible[Math.max(0, Math.min(visible.length - 1, index + offset))]?.id ?? null)
          break
        }
        case 'G':
          event.preventDefault()
          select(visible.at(-1)?.id ?? null)
          break
        case 'l':
          event.preventDefault()
          setSidebarFocus(false)
          target?.blur()
          break
        case 'Enter':
          if (
            active &&
            view.type !== 'trash' &&
            (!target?.closest('button') || target.closest('.sidebar'))
          ) {
            event.preventDefault()
            expand(active)
          }
          break
        case 'o':
        case 'O':
          if (canCapture) {
            event.preventDefault()
            flushSync(() => startCapture(active ? { id: active.id, before: key === 'O' } : undefined))
          }
          break
        case 'i':
        case 'a':
          if (active && view.type !== 'trash') {
            event.preventDefault()
            startEdit(active, key === 'a')
          }
          break
        case 'x':
          if (active && view.type !== 'trash') {
            event.preventDefault()
            toggleTask(active)
          }
          break
        case 'p':
          if (copied && canCapture) {
            event.preventDefault()
            const { id: _id, ...draft } = copied
            run({
              type: 'create',
              tasks: [
                {
                  ...draft,
                  project: active?.project || captureDefaults.project,
                },
              ],
              anchor: active?.id,
            }).then((result) => {
              if (result) inform('Task pasted')
            })
          }
          break
        case 'u':
          event.preventDefault()
          run({ type: 'undo' })
          break
        case '/':
          event.preventDefault()
          flushSync(() => go({ type: 'search' }))
          break
        case '?':
          event.preventDefault()
          setModal({ type: 'help' })
          break
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  })

  function nav(next: View, label: string, icon: React.ReactNode, count?: number) {
    return (
      <button className={`nav-item ${sameView(view, next) ? 'active' : ''}`} onClick={() => go(next)}>
        {icon}
        <span>{label}</span>
        {count !== undefined && count > 0 && <span className="nav-count">{count}</span>}
      </button>
    )
  }
  function renderTask(task: Task, isTrash = false) {
    return (
      <TaskRow
        key={task.id}
        task={task}
        today={today}
        currentView={view}
        selected={selected === task.id}
        expanded={expanded === task.id && !isTrash}
        focus={titleFocus?.id === task.id ? titleFocus : null}
        projects={[
          'Inbox',
          ...projects,
          ...(snapshot.archived.includes(task.project) ? [task.project] : []),
        ]}
        onSelect={() => select(task.id, false)}
        onExpand={() => expand(task)}
        onPatch={(patch, expected) => changeTask(task, patch, expected)}
        onNotice={inform}
        onToggle={() => toggleTask(task)}
        onDelete={() => deleteTask(task)}
        onRestore={isTrash ? () => restoreTask(task) : undefined}
        onRef={(element) => {
          if (element) rowRefs.current.set(task.id, element)
          else rowRefs.current.delete(task.id)
        }}
      />
    )
  }
  function captureForm() {
    return (
      <form className={`capture ${focused || showCapture ? 'is-focused' : ''}`} onSubmit={submitCapture}>
        <div className="capture-main">
          <Plus size={19} />
          <input
            ref={captureRef}
            value={capture}
            onChange={(event) => setCapture(event.target.value)}
            onFocus={() => {
              setFocused(true)
              setShowCapture(true)
            }}
            onBlur={() => setFocused(false)}
            placeholder={
              captureAnchor ? `Add a task ${captureAnchor.before ? 'above' : 'below'}…` : 'Add a task…'
            }
            aria-label="Add a task"
          />
          <button className="capture-add" type="submit" disabled={!parsedCapture.title}>
            {parsedCapture.title ? (
              <>
                Add task <ArrowRight size={14} />
              </>
            ) : (
              <kbd>{modifier} N</kbd>
            )}
          </button>
        </div>
        {(focused || capture || showCapture) && (
          <div className="capture-meta">
            <span className="mini-badge blue">
              <Folder size={12} />
              {parsedCapture.project}
            </span>
            {parsedCapture.date && (
              <span className="mini-badge yellow">
                <CalendarDays size={12} />
                {parsedCapture.date === today ? 'Today' : prettyDate(parsedCapture.date)}
              </span>
            )}
            {parsedCapture.tags?.map((tag) => (
              <span className="mini-badge purple" key={tag}>
                <Hash size={12} />
                {tag}
              </span>
            ))}
            <span className="capture-hint">Use @project, #tag, today or tomorrow</span>
          </div>
        )}
      </form>
    )
  }
  const nowLabel = new Date(`${today}T12:00:00`).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })
  return (
    <div
      className="app"
      onFocusCapture={(event) => {
        setInputMode(
          !!(event.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"]'),
        )
      }}
      onBlurCapture={(event) => {
        if (
          !event.relatedTarget ||
          !(event.relatedTarget as HTMLElement).closest('input,textarea,select,[contenteditable="true"]')
        )
          setInputMode(false)
      }}
    >
      <aside ref={sidebarRef} className={`sidebar ${sidebarFocus ? 'keyboard-focus' : ''}`}>
        <div className="app-brand">
          <span className="brand-icon">
            <Check size={19} strokeWidth={2.8} />
          </span>
          <span>SimpleToDo</span>
        </div>
        <div className="sidebar-body">
          <button
            className={`search-button ${view.type === 'search' ? 'active' : ''}`}
            onClick={() => go({ type: 'search' })}
          >
            <Search size={15} />
            <span>Search tasks</span>
            <kbd>{modifier} K</kbd>
          </button>
          <div className="primary-nav">
            {nav({ type: 'today' }, 'Today', <Sun size={17} />, todayTasks.length)}
            {nav(
              { type: 'inbox' },
              'Inbox',
              <Inbox size={17} />,
              activeTasks.filter((task) => !task.completed && isInbox(task.project)).length,
            )}
          </div>
          <section className="nav-section">
            <div className="section-heading">
              <button
                className="icon-button"
                aria-label={projectsOpen ? 'Collapse projects' : 'Expand projects'}
                aria-expanded={projectsOpen}
                onClick={() => setProjectsOpen(!projectsOpen)}
              >
                {projectsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              <button
                className={`projects-heading ${view.type === 'overview' ? 'active' : ''}`}
                aria-current={view.type === 'overview' ? 'page' : undefined}
                onClick={() => go({ type: 'overview' })}
              >
                Projects
              </button>
              <button
                className="icon-button project-overview"
                title="All projects"
                aria-label="All projects"
                onClick={() => go({ type: 'projects' })}
              >
                <Folder size={14} />
              </button>
              <button
                className="icon-button"
                title="New project"
                aria-label="New project"
                onClick={() => openProject()}
              >
                <Plus size={16} />
              </button>
            </div>
            {projectsOpen && (
              <div className="section-items">
                {projects.map((name) => (
                  <React.Fragment key={name}>
                    {nav(
                      { type: 'project', name },
                      name,
                      <Folder size={16} />,
                      activeTasks.filter((task) => task.project === name && !task.completed).length,
                    )}
                  </React.Fragment>
                ))}
                {projects.length === 0 && (
                  <button className="sidebar-empty" onClick={() => openProject()}>
                    <Plus size={14} /> Add project
                  </button>
                )}
              </div>
            )}
          </section>
          {tags.length > 0 && (
            <section className="nav-section tags-section">
              <div className="section-heading">
                <button onClick={() => setTagsOpen(!tagsOpen)}>
                  {tagsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <span>Tags</span>
                </button>
              </div>
              {tagsOpen && (
                <div className="section-items">
                  {tags.map((name) => (
                    <React.Fragment key={name}>
                      {nav({ type: 'tag', name }, name, <Hash size={15} />)}
                    </React.Fragment>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
        <div className="sidebar-footer">
          {nav({ type: 'archive' }, 'Archive', <Archive size={16} />)}
          {nav({ type: 'trash' }, 'Trash', <Trash2 size={16} />, snapshot.trash.length)}
          <div className="footer-rule" />
          <button className="nav-item" onClick={() => setModal({ type: 'settings' })}>
            <Settings2 size={17} />
            <span>Settings</span>
          </button>
        </div>
      </aside>
      <main className="workspace">
        <header className="workspace-top">
          <div className="breadcrumbs">
            <span>Workspace</span>
            <ChevronRight size={14} />
            <b>{viewTitle}</b>
          </div>
          <div className="top-actions">
            <button
              className="icon-button help-button"
              title="Keyboard shortcuts"
              aria-label="Keyboard shortcuts"
              onClick={() => setModal({ type: 'help' })}
            >
              <CircleHelp size={19} />
            </button>
          </div>
        </header>
        <div className="content-scroll">
          <div className="content">
            {settings?.firstRun && (
              <div className="banner">
                <FolderOpen size={21} />
                <div>
                  <b>Choose where your tasks live</b>
                  <p>SimpleToDo keeps your data in a local folder.</p>
                </div>
                <button className="secondary-button" onClick={() => configure('folder')}>
                  Choose folder
                </button>
                <button className="primary-button" onClick={() => configure('accept')}>
                  Use default
                </button>
              </div>
            )}
            <div className="page-header">
              <div>
                <div className="title-line">
                  <h1>{viewTitle}</h1>
                  {view.type === 'today' && (
                    <span className="title-sun">
                      <Sun size={23} />
                    </span>
                  )}
                </div>
                <p>
                  {view.type === 'today'
                    ? nowLabel
                    : view.type === 'inbox'
                      ? 'A place for new and unfiled tasks'
                      : view.type === 'projects'
                        ? 'Browse individual projects'
                        : view.type === 'overview'
                          ? `${incomplete.length} open ${incomplete.length === 1 ? 'task' : 'tasks'} across ${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`
                          : view.type === 'archive'
                            ? 'Archived projects'
                            : view.type === 'trash'
                              ? 'Recover recently deleted tasks'
                              : view.type === 'search'
                                ? 'Find tasks across all your projects'
                                : `${incomplete.length} ${incomplete.length === 1 ? 'task' : 'tasks'} remaining`}
                </p>
              </div>
              {view.type === 'project' && (
                <div className="project-menu-wrap">
                  <button
                    className="icon-button project-options"
                    onClick={() => setProjectMenu(!projectMenu)}
                    title="Project options"
                    aria-label="Project options"
                  >
                    <MoreHorizontal size={23} />
                  </button>
                  {projectMenu && (
                    <div className="popover">
                      <button onClick={() => openProject(view.name)}>
                        <Pencil size={15} /> Rename project
                      </button>
                      <button
                        onClick={() => {
                          run({
                            type: isArchiveProject ? 'unarchive' : 'archive',
                            name: view.name,
                          }).then((result) => {
                            if (result)
                              go(
                                isArchiveProject
                                  ? { type: 'project', name: view.name }
                                  : { type: 'archive' },
                              )
                          })
                        }}
                      >
                        {isArchiveProject ? <ArchiveRestore size={15} /> : <Archive size={15} />}{' '}
                        {isArchiveProject ? 'Restore project' : 'Archive project'}
                      </button>
                    </div>
                  )}
                </div>
              )}
              {(view.type === 'projects' || view.type === 'overview') && (
                <button className="primary-button" onClick={() => openProject()}>
                  <Plus size={16} /> New project
                </button>
              )}
            </div>
            {view.type === 'search' && (
              <div className="search-field">
                <Search size={19} />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search titles, notes, tags…"
                  aria-label="Search tasks"
                />
                {query && (
                  <button
                    className="icon-button"
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery('')
                      searchRef.current?.focus()
                    }}
                  >
                    <X size={17} />
                  </button>
                )}
              </div>
            )}
            {canCapture && !captureAnchor && captureForm()}
            {(view.type === 'projects' || view.type === 'archive') && (
              <div className="project-list">
                {(view.type === 'archive' ? snapshot.archived : projects).map((name) => (
                  <div className="project-tile" key={name}>
                    <button
                      className="project-tile-main"
                      onClick={() => {
                        if (view.type !== 'archive') go({ type: 'project', name })
                      }}
                      disabled={view.type === 'archive'}
                    >
                      <span className="project-tile-icon">
                        <Folder size={22} />
                      </span>
                      <span>
                        <b>{name}</b>
                        <small>
                          {view.type === 'archive'
                            ? 'Archived project'
                            : `${snapshot.tasks.filter((task) => task.project === name && !task.completed).length} open tasks`}
                        </small>
                      </span>
                      {view.type !== 'archive' && <ChevronRight size={19} />}
                    </button>
                    {view.type === 'archive' && (
                      <button
                        title="Restore project"
                        aria-label={`Restore ${name}`}
                        className="icon-button"
                        onClick={() => run({ type: 'unarchive', name })}
                      >
                        <ArchiveRestore size={19} />
                      </button>
                    )}
                  </div>
                ))}
                {(view.type === 'archive' ? snapshot.archived : projects).length === 0 && (
                  <EmptyState
                    icon={view.type === 'archive' ? <Archive size={29} /> : <FolderPlus size={29} />}
                    title={view.type === 'archive' ? 'Nothing archived' : 'No projects yet'}
                    description={
                      view.type === 'archive'
                        ? 'Archived projects will appear here.'
                        : 'Create a project to organize related tasks.'
                    }
                  />
                )}
              </div>
            )}
            {view.type !== 'projects' && view.type !== 'archive' && (
              <div className="task-list" aria-label="Tasks">
                {loaded && view.type === 'overview' && !matchingTasks.length && (
                  <EmptyState
                    icon={<Folder size={29} />}
                    title="No open project tasks"
                    description={
                      projects.length
                        ? 'Open a project to add a task.'
                        : 'Create a project to start organizing your tasks.'
                    }
                  />
                )}
                {loaded && view.type !== 'overview' && matchingTasks.length === 0 && !captureAnchor && (
                  <EmptyState
                    icon={
                      view.type === 'today' ? (
                        <Sun size={32} />
                      ) : view.type === 'inbox' ? (
                        <Inbox size={29} />
                      ) : view.type === 'search' ? (
                        <Search size={29} />
                      ) : view.type === 'trash' ? (
                        <Trash2 size={29} />
                      ) : (
                        <ListTodo size={29} />
                      )
                    }
                    title={
                      view.type === 'today'
                        ? 'You’re all caught up'
                        : view.type === 'inbox'
                          ? 'Your inbox is clear'
                          : view.type === 'search'
                            ? query
                              ? 'No matching tasks'
                              : 'Search your tasks'
                            : view.type === 'trash'
                              ? 'Trash is empty'
                              : 'No tasks yet'
                    }
                    description={
                      view.type === 'today'
                        ? 'Enjoy a little breathing room, or add something new.'
                        : view.type === 'inbox'
                          ? 'Capture something whenever it comes to mind.'
                          : view.type === 'search'
                            ? query
                              ? 'Try a different keyword.'
                              : 'Find anything by title, note, project, or tag.'
                            : view.type === 'trash'
                              ? 'Deleted tasks will show up here.'
                              : 'Add your first task to get started.'
                    }
                  />
                )}
                {!loaded && <div className="loading">Loading tasks…</div>}
                {groups.map((group, index) => {
                  if (group.kind === 'completed')
                    return (
                      <section className="task-group completed-group" key="completed">
                        <button
                          className="group-heading completed-toggle"
                          onClick={() => setShowCompleted(!showCompleted)}
                        >
                          {showCompleted ? <ChevronDown size={15} /> : <ChevronRight size={15} />}{' '}
                          <span>Completed</span>
                          <span className="group-count">{completed.length}</span>
                        </button>
                        {group.tasks.map((task) => (
                          <React.Fragment key={task.id}>
                            {captureAnchor?.id === task.id && captureAnchor.before && captureForm()}
                            {renderTask(task)}
                            {captureAnchor?.id === task.id && !captureAnchor.before && captureForm()}
                          </React.Fragment>
                        ))}
                      </section>
                    )
                  if (!group.tasks.length) return null
                  return (
                    <section
                      className={`task-group ${group.kind || ''}`}
                      key={`${group.title || 'tasks'}-${index}`}
                    >
                      {group.title && (
                        <div className="group-heading">
                          {group.kind === 'overdue' && <Clock3 size={14} />}
                          <span>{group.title}</span>
                          <span className="group-count">{group.tasks.length}</span>
                        </div>
                      )}
                      {group.tasks.map((task) => (
                        <React.Fragment key={task.id}>
                          {captureAnchor?.id === task.id && captureAnchor.before && captureForm()}
                          {renderTask(task, view.type === 'trash')}
                          {captureAnchor?.id === task.id && !captureAnchor.before && captureForm()}
                        </React.Fragment>
                      ))}
                    </section>
                  )
                })}
              </div>
            )}
          </div>
        </div>
        <footer className="statusbar">
          <div className="status-left">
            <span className={`mode-label ${inputMode ? 'insert' : ''}`}>
              {settings?.vim === false ? 'READY' : inputMode ? 'INSERT' : 'NORMAL'}
            </span>
            {pending && <span className="pending-key">{pending}</span>}
            <span className="status-separator" />
            <span>
              {notice ||
                (settings?.vim === false ? 'Keyboard navigation available' : 'Press ? for shortcuts')}
            </span>
          </div>
          <div className="status-right">
            <span className="status-count">
              {visible.length
                ? `${Math.max(1, visible.findIndex((task) => task.id === selected) + 1)} / ${visible.length}`
                : '0 tasks'}
            </span>
            <span className="status-separator" />
            <span className="local-status">
              <i /> Local
            </span>
          </div>
        </footer>
      </main>
      {modal && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setModal(null)
          }}
        >
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label={
              modal.type === 'help'
                ? 'Keyboard shortcuts'
                : modal.type === 'settings'
                  ? 'Settings'
                  : 'Project'
            }
          >
            <div className="modal-title">
              <h2>
                {modal.type === 'settings'
                  ? 'Settings'
                  : modal.type === 'help'
                    ? 'Keyboard shortcuts'
                    : modal.original
                      ? 'Rename project'
                      : 'New project'}
              </h2>
              <button className="icon-button" onClick={() => setModal(null)} aria-label="Close">
                <X size={20} />
              </button>
            </div>
            {modal.type === 'help' && (
              <div className="shortcut-list">
                {SHORTCUTS.map(([keys, label]) => (
                  <div className="shortcut-row" key={keys}>
                    <span>{label}</span>
                    <kbd>{keys}</kbd>
                  </div>
                ))}
              </div>
            )}
            {modal.type === 'project' && (
              <form onSubmit={saveProject}>
                <label className="form-label" htmlFor="project-name">
                  Project name
                </label>
                <input
                  autoFocus
                  id="project-name"
                  ref={modalRef}
                  className="text-field"
                  value={projectInput}
                  onChange={(event) => {
                    setProjectError('')
                    setProjectInput(event.target.value)
                  }}
                  placeholder="e.g. Home, Work…"
                />
                {projectError && (
                  <p role="alert" className="project-error">
                    {projectError}
                  </p>
                )}
                <div className="modal-actions">
                  <button className="secondary-button" type="button" onClick={() => setModal(null)}>
                    Cancel
                  </button>
                  <button className="primary-button" disabled={!projectInput.trim()} type="submit">
                    {modal.original ? 'Save changes' : 'Create project'}
                  </button>
                </div>
              </form>
            )}
            {modal.type === 'settings' && (
              <div className="settings-body">
                <div className="setting-row">
                  <div className="setting-icon">
                    <Keyboard size={19} />
                  </div>
                  <div className="setting-text">
                    <b>Vim keybindings</b>
                    <small>Navigate and manage tasks from the keyboard.</small>
                  </div>
                  <button
                    className={`switch ${settings?.vim !== false ? 'on' : ''}`}
                    role="switch"
                    disabled={!settings || savingVim}
                    aria-checked={settings?.vim !== false}
                    aria-label="Vim keybindings"
                    onClick={() => configure('vim')}
                  >
                    <span />
                  </button>
                </div>
                <div className="setting-row folder-setting">
                  <div className="setting-icon">
                    <FolderOpen size={19} />
                  </div>
                  <div className="setting-text">
                    <b>Task folder</b>
                    <small title={settings?.folder}>{settings?.folder || 'Loading…'}</small>
                  </div>
                  <button className="secondary-button" onClick={() => configure('folder')}>
                    Change
                  </button>
                </div>
                <div className="setting-row">
                  <div className="setting-icon">
                    <ClipboardCopy size={19} />
                  </div>
                  <div className="setting-text">
                    <b>MCP integration</b>
                    <small>Connect your tasks to AI assistants.</small>
                  </div>
                  <button
                    className="secondary-button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(settings?.mcp || '')
                        inform('MCP configuration copied')
                      } catch (error) {
                        inform(String(error))
                      }
                    }}
                  >
                    Copy config
                  </button>
                </div>
                <div className="setting-row">
                  <div className="setting-icon">
                    <Download size={19} />
                  </div>
                  <div className="setting-text">
                    <b>SimpleToDo v{settings?.version}</b>
                    <small role="status">{updater.message}</small>
                  </div>
                  <button
                    className={updater.available ? 'primary-button' : 'secondary-button'}
                    disabled={updater.busy}
                    onClick={updater.update}
                  >
                    {updater.available ? 'Download ZIP' : 'Check for updates'}
                  </button>
                </div>
                <div className="settings-footer">Your tasks are stored locally in plain files.</div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function EmptyState({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode
  title: string
  description: string
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon}</div>
      <h2>{title}</h2>
      <p>{description}</p>
    </div>
  )
}

function useTextDraft(
  diskValue: string,
  commit: (value: string, expected: string) => Promise<Snapshot | null>,
  onNotice: (message: string) => void,
) {
  const [value, setValue] = useState(diskValue)
  const [conflicted, setConflicted] = useState(false)
  const draft = useRef(diskValue)
  const base = useRef(diskValue)
  const saving = useRef(false)
  const diskRef = useRef(diskValue)
  diskRef.current = diskValue
  useEffect(() => {
    if (saving.current) return
    if (draft.current === base.current || draft.current === diskValue) {
      base.current = diskValue
      draft.current = diskValue
      setValue(diskValue)
      setConflicted(false)
    } else if (base.current !== diskValue) {
      setConflicted(true)
      onNotice('Task changed on disk. Review your draft.')
    }
  }, [diskValue])
  function change(next: string) {
    draft.current = next
    setValue(next)
  }
  function discard() {
    base.current = diskValue
    draft.current = diskValue
    setValue(diskValue)
    setConflicted(false)
  }
  async function submit(expected: string) {
    const next = draft.current
    if (next === diskRef.current) {
      discard()
      return
    }
    if (next === base.current || saving.current) return
    if (expected !== diskRef.current) {
      setConflicted(true)
      onNotice('Task changed on disk. Review your draft.')
      return
    }
    saving.current = true
    const result = await commit(next, expected)
    saving.current = false
    if (result) {
      base.current = next
      if (next === draft.current) setConflicted(false)
    } else setConflicted(true)
  }
  function save() {
    if (!conflicted) void submit(base.current)
  }
  function overwrite() {
    void submit(diskValue)
  }
  return { value, change, discard, save, overwrite, conflicted }
}

function ConflictActions({
  label,
  diskValue,
  onDiscard,
  onSave,
}: {
  label: string
  diskValue: string
  onDiscard(): void
  onSave(): void
}) {
  return (
    <div className="conflict">
      <b>{label} changed on disk</b>
      <div className="conflict-value">{diskValue || '(empty)'}</div>
      <div>
        <button className="secondary-button" onClick={onDiscard}>
          Use disk version
        </button>
        <button className="secondary-button" onClick={onSave}>
          Save my edit
        </button>
      </div>
    </div>
  )
}

type TaskRowProps = {
  task: Task
  today: string
  currentView: View
  selected: boolean
  expanded: boolean
  focus: { end: boolean; key: number } | null
  projects: string[]
  onSelect(): void
  onExpand(): void
  onPatch(patch: Partial<Draft>, expected?: Partial<Task>): Promise<Snapshot | null>
  onNotice(message: string): void
  onToggle(): void
  onDelete(): void
  onRestore?: () => void
  onRef(element: HTMLElement | null): void
}
function TaskRow({
  task,
  today,
  currentView,
  selected,
  expanded,
  focus,
  projects,
  onSelect,
  onExpand,
  onPatch,
  onNotice,
  onToggle,
  onDelete,
  onRestore,
  onRef,
}: TaskRowProps) {
  const titleRef = useRef<HTMLInputElement>(null)
  const skipTagBlur = useRef(false)
  const [tags, setTags] = useState(task.tags.join(', '))
  const titleEdit = useTextDraft(
    task.title,
    (value, expected) => onPatch({ title: value.trim() }, { title: expected }),
    onNotice,
  )
  const noteEdit = useTextDraft(
    task.notes,
    (value, expected) => onPatch({ notes: value }, { notes: expected }),
    onNotice,
  )
  useEffect(() => {
    setTags(task.tags.join(', '))
  }, [task.tags.join(', ')])
  useLayoutEffect(() => {
    if (focus && expanded) {
      titleRef.current?.focus()
      const position = focus.end ? titleRef.current?.value.length || 0 : 0
      titleRef.current?.setSelectionRange(position, position)
    }
  }, [focus?.key])
  function saveTags() {
    if (skipTagBlur.current) {
      skipTagBlur.current = false
      return
    }
    const next = [
      ...new Set(
        tags
          .split(/[,\s]+/)
          .map((tag) => tag.replace(/^#/, '').trim())
          .filter(Boolean),
      ),
    ]
    if (next.some((tag) => !/^[\p{L}\p{N}_-]+$/u.test(tag))) {
      onNotice('Tags can contain letters, numbers, underscores and hyphens.')
      return
    }
    if (next.join(', ') !== task.tags.join(', ')) onPatch({ tags: next })
    setTags(next.join(', '))
  }
  return (
    <article
      ref={onRef}
      className={`task-card ${selected ? 'selected' : ''} ${expanded ? 'expanded' : ''} ${task.completed ? 'done' : ''}`}
      onClick={onSelect}
    >
      <div className="task-row">
        {onRestore ? (
          <span className="deleted-icon">
            <Trash2 size={17} />
          </span>
        ) : (
          <button
            className="task-checkbox"
            role="checkbox"
            aria-checked={task.completed}
            aria-label={`${task.completed ? 'Mark incomplete' : 'Complete'} ${task.title}`}
            onClick={(event) => {
              event.stopPropagation()
              onToggle()
            }}
          >
            {task.completed && <Check size={14} strokeWidth={2.8} />}
          </button>
        )}
        <button
          className="task-summary"
          onClick={
            onRestore
              ? undefined
              : (event) => {
                  event.stopPropagation()
                  onExpand()
                }
          }
          onFocus={onSelect}
        >
          <span className="task-title">{task.title}</span>
          {!expanded &&
            currentView.type !== 'overview' &&
            (task.notes ||
              task.tags.length > 0 ||
              (task.date && currentView.type !== 'today') ||
              (currentView.type !== 'project' &&
                currentView.type !== 'inbox' &&
                !isInbox(task.project))) && (
              <span className="task-meta">
                {currentView.type !== 'project' &&
                  currentView.type !== 'inbox' &&
                  !isInbox(task.project) && (
                    <span className="task-project">
                      <Folder size={12} />
                      {task.project}
                    </span>
                  )}
                {task.date && currentView.type !== 'today' && (
                  <span
                    className={`task-date ${task.date < today && !task.completed ? 'overdue-date' : ''}`}
                  >
                    <CalendarDays size={12} />
                    {task.date === today ? 'Today' : prettyDate(task.date)}
                  </span>
                )}
                {task.tags.map((tag) => (
                  <span className="task-tag" key={tag}>
                    #{tag}
                  </span>
                ))}
                {task.notes && (
                  <span className="note-indicator" title="Has notes">
                    <ListTodo size={13} />
                  </span>
                )}
              </span>
            )}
        </button>
        {currentView.type === 'overview' && !expanded && (
          <span className="task-project overview-project" title={task.project}>
            <Folder size={13} />
            <span>{task.project}</span>
          </span>
        )}
        {currentView.type === 'today' && task.date && task.date < today && !task.completed && (
          <span className="carry-date">{prettyDate(task.date)}</span>
        )}
        {onRestore ? (
          <button
            className="secondary-button restore-button"
            onClick={(event) => {
              event.stopPropagation()
              onRestore()
            }}
          >
            <ArchiveRestore size={15} /> Restore
          </button>
        ) : (
          <button
            className="icon-button task-expand"
            onClick={(event) => {
              event.stopPropagation()
              onExpand()
            }}
            aria-label={expanded ? 'Collapse details' : 'Expand details'}
          >
            {expanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
          </button>
        )}
      </div>
      {expanded && (
        <div className="task-details">
          <input
            ref={titleRef}
            className="edit-title"
            aria-label="Task title"
            value={titleEdit.value}
            onChange={(event) => titleEdit.change(event.target.value)}
            onBlur={() => {
              if (titleEdit.value.trim()) titleEdit.save()
              else titleEdit.discard()
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') {
                event.preventDefault()
                event.currentTarget.blur()
              }
              if (event.key === 'Escape') {
                event.stopPropagation()
                titleEdit.discard()
                event.currentTarget.blur()
              }
            }}
          />
          {titleEdit.conflicted && (
            <ConflictActions
              label="Title"
              diskValue={task.title}
              onDiscard={titleEdit.discard}
              onSave={titleEdit.overwrite}
            />
          )}
          <textarea
            aria-label="Task notes"
            placeholder="Add notes…"
            value={noteEdit.value}
            onChange={(event) => noteEdit.change(event.target.value)}
            onBlur={noteEdit.save}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault()
                event.currentTarget.blur()
              }
              if (event.key === 'Escape') {
                event.stopPropagation()
                noteEdit.discard()
                event.currentTarget.blur()
              }
            }}
          />
          {noteEdit.conflicted && (
            <ConflictActions
              label="Notes"
              diskValue={task.notes}
              onDiscard={noteEdit.discard}
              onSave={noteEdit.overwrite}
            />
          )}
          <div className="detail-controls">
            <label>
              <Folder size={14} />
              <select
                aria-label="Project"
                value={projectName(task)}
                onChange={(event) => onPatch({ project: event.target.value })}
              >
                {projects.map((project) => (
                  <option key={project} value={project}>
                    {project}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <CalendarDays size={14} />
              <input
                aria-label="Task date"
                type="date"
                value={task.date || ''}
                onChange={(event) => onPatch({ date: event.target.value || null })}
              />
            </label>
            <label className="tag-edit">
              <Tag size={14} />
              <input
                aria-label="Task tags"
                placeholder="Add tags…"
                value={tags}
                onChange={(event) => setTags(event.target.value)}
                onBlur={saveTags}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return
                  if (event.key === 'Enter') event.currentTarget.blur()
                  if (event.key === 'Escape') {
                    event.stopPropagation()
                    skipTagBlur.current = true
                    setTags(task.tags.join(', '))
                    event.currentTarget.blur()
                  }
                }}
              />
            </label>
            <button
              className="icon-button delete-button"
              title="Delete task"
              aria-label="Delete task"
              onClick={onDelete}
            >
              <Trash2 size={17} />
            </button>
          </div>
        </div>
      )}
    </article>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
