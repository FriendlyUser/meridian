// Domain types shared by core rules, platform adapters, UI and tests.

export type Color = 'blue' | 'orange' | 'mint' | 'gold' | 'pink' | 'violet';
export type TimerMode = 'work' | 'short' | 'long';

export interface Repeat {
  unit: 'day' | 'weekday' | 'week' | 'month' | 'year';
  n: number;
}

export interface List {
  id: string;
  name: string;
  color: string;
}

export interface MeridianCalendar {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  reminders: boolean;
  lead: number | null;
}

export interface Task {
  id: string;
  listId: string;
  title: string;
  notes: string;
  due: string | null;
  time: string | null;
  duration: number | null;
  priority: number;
  done: boolean;
  doneAt: number | null;
  parentId: string | null;
  order: number;
  repeat: Repeat | null;
  est: number;
  status: 'todo' | 'doing' | 'done';
  myDay: string | null;
  created: number;
}

export interface EventItem {
  id: string;
  calendarId: string;
  title: string;
  date: string;
  endDate: string | null;
  start: string | null;
  end: string | null;
  color: string | null;
  notes: string;
  place: string;
  repeat: Repeat | null;
  reminder: number | null;
  journal?: boolean;
  [key: string]: any;
}

export interface NoteItem {
  id: string;
  title: string;
  body: string;
  items: Array<{ id: string; text: string; done: boolean }> | null;
  color: string;
  pinned: boolean;
  archived: boolean;
  date: string | null;
  locked: { iv: string; ct: string } | null;
  journal?: boolean;
  created: number;
  updated: number;
  [key: string]: any;
}

export interface Habit {
  id: string;
  name: string;
  color: string;
  days: number[];
  perWeek: number;
  log: Record<string, number>;
  archived: boolean;
  created: number;
}

export interface Session {
  id: string;
  at: number;
  minutes: number;
  taskId: string | null;
  label: string;
}

export interface FocusSettings {
  work: number;
  short: number;
  long: number;
  every: number;
  sound: boolean;
  auto: boolean;
}

export interface PhoneCalRef {
  id: number;
  name: string;
  account: string;
  at: number;
  count: number;
}

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  weekStart: 0 | 1;
  hour12: boolean;
  reminders: boolean;
  defaultCalendar: string;
  reminderLead: number;
  systemNotifications: boolean;
  systemNotificationLead: number;
  systemCalendars: number[];
  focus: FocusSettings;
  vault: { salt: string; check: { iv: string; ct: string } } | null;
  calendarExport: PhoneCalRef | null;
  calendarExports: Record<string, PhoneCalRef>;
  lastBackup?: number | null;
}

export interface TimerState {
  mode: TimerMode;
  running: boolean;
  endsAt: number;
  left: number;
  round: number;
}

export interface UiState {
  timer?: TimerState;
  focusTask?: string | null;
  tasks?: { scope: string; mode: string; showDone: boolean };
  [key: string]: any;
}

export interface Workspace {
  version: number;
  settings: Settings;
  profile: { xp: number };
  lists: List[];
  calendars: MeridianCalendar[];
  tasks: Task[];
  events: EventItem[];
  notes: NoteItem[];
  habits: Habit[];
  sessions: Session[];
  ui: UiState;
  seeded: boolean;
}