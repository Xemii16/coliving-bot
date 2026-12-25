import {
  table,
  integer,
  text,
  real,
  boolean,
  json,
  index,
  uniqueIndex,
  sql,
} from 'sdk/db';

// No foreign keys: tgcloud runs SQLite with PRAGMA foreign_keys = OFF.
// Referential integrity is enforced in tgcloud/lib/dbHelpers.js.

export const groups = table('groups', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  chatId: integer('chat_id').unique().notNull(),
  title: text('title').notNull().default('Coliving'),
  topicId: integer('topic_id'),
  lang: text('lang').notNull().default('en'),
  timezone: text('timezone').notNull().default('Europe/Kyiv'),
  currency: text('currency').notNull().default('UAH'),

  rotationMode: text('rotation_mode').notNull().default('auto_balance'), // 'shift' | 'smart_random' | 'auto_balance'
  shiftStep: integer('shift_step').notNull().default(1),
  rotationOffset: integer('rotation_offset').notNull().default(0),

  cadenceType: text('cadence_type').notNull().default('manual'), // 'manual' | 'weekly' | 'biweekly' | 'every_n_days'
  cadenceDays: integer('cadence_days').notNull().default(7),
  scheduleDow: integer('schedule_dow').notNull().default(0), // 0=Sun..6=Sat
  scheduleHour: integer('schedule_hour').notNull().default(10),
  nextRunAt: integer('next_run_at'),

  verifyMode: text('verify_mode').notNull().default('trust_admin'), // 'trust_admin' | 'photo_required' | 'admin_approve'
  deadlineMode: text('deadline_mode').notNull().default('next_schedule'), // 'next_schedule' | 'fixed_hours'
  deadlineHours: integer('deadline_hours').notNull().default(72),
  reminderBeforeHours: integer('reminder_before_hours').notNull().default(12),
  overduePingEnabled: boolean('overdue_ping_enabled').notNull().default(true),

  allowResidentPurchases: boolean('allow_resident_purchases').notNull().default(true),
  treasurerResidentId: integer('treasurer_resident_id'),

  isActive: boolean('is_active').notNull().default(true),
  createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
});

export const residents = table('residents', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  groupId: integer('group_id').notNull(),
  tgUserId: integer('tg_user_id'),
  username: text('username'),
  contactNumber: text('contact_number'),
  displayName: text('display_name').notNull(),
  status: text('status').notNull().default('active'), // 'active' | 'paused' | 'discovered' | 'removed'
  isBotAdmin: boolean('is_bot_admin').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
}, (t) => ({
  groupStatusIdx: index('idx_residents_group_status').on(t.groupId, t.status),
  groupTgUserIdx: index('idx_residents_group_tg_user').on(t.groupId, t.tgUserId).deprecated('replaced by unique index uidx_residents_group_tg_user'),
  groupTgUserUidx: uniqueIndex('uidx_residents_group_tg_user').on(t.groupId, t.tgUserId),
}));

export const rooms = table('rooms', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  groupId: integer('group_id').notNull(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
}, (t) => ({
  groupActiveIdx: index('idx_rooms_group_active').on(t.groupId, t.isActive, t.sortOrder),
}));

export const sections = table('sections', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  groupId: integer('group_id').notNull(),
  roomId: integer('room_id'),
  name: text('name').notNull(),
  room: text('room'),
  tasks: json('tasks').notNull().default([]),
  peopleNeeded: integer('people_needed').notNull().default(1),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
}, (t) => ({
  groupActiveIdx: index('idx_sections_group_active').on(t.groupId, t.isActive, t.sortOrder),
  roomIdx: index('idx_sections_room').on(t.roomId, t.sortOrder),
}));

export const specialCleanings = table('special_cleanings', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  groupId: integer('group_id').notNull(),
  title: text('title').notNull(),
  notes: text('notes'),
  attachSectionId: integer('attach_section_id'),
  peopleNeeded: integer('people_needed').notNull().default(1),
  pinnedResidentId: integer('pinned_resident_id'),
  repeatEveryCycles: integer('repeat_every_cycles'), // null = one-off
  cyclesUntilDue: integer('cycles_until_due').notNull().default(1),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
}, (t) => ({
  groupActiveIdx: index('idx_special_cleanings_group_active').on(t.groupId, t.isActive),
}));

export const cycles = table('cycles', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  groupId: integer('group_id').notNull(),
  cycleNumber: integer('cycle_number').notNull(),
  rotationModeUsed: text('rotation_mode_used').notNull(),
  status: text('status').notNull().default('active'), // 'active' | 'completed' | 'cancelled'
  messageId: integer('message_id'),
  deadlineAt: integer('deadline_at'),
  midReminderSentAt: integer('mid_reminder_sent_at'),
  reminderSentAt: integer('reminder_sent_at'),
  overdueSentAt: integer('overdue_sent_at'),
  createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
}, (t) => ({
  groupStatusIdx: index('idx_cycles_group_status').on(t.groupId, t.status),
  groupCycleNumUidx: uniqueIndex('uidx_cycles_group_num').on(t.groupId, t.cycleNumber),
}));

export const cycleAssignments = table('cycle_assignments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  cycleId: integer('cycle_id').notNull(),
  groupId: integer('group_id').notNull(),
  sectionId: integer('section_id'),
  specialCleaningId: integer('special_cleaning_id'),
  residentId: integer('resident_id').notNull(),
  roomName: text('room_name'),
  sectionName: text('section_name').notNull(),
  tasks: json('tasks').notNull().default([]),
  isRest: boolean('is_rest').notNull().default(false),
  status: text('status').notNull().default('pending'), // 'pending' | 'pending_review' | 'done' | 'redo'
  completedAt: integer('completed_at'),
  completedByTgId: integer('completed_by_tg_id'),
  completedByAdmin: boolean('completed_by_admin').notNull().default(false),
  proofPhotoFileId: text('proof_photo_file_id'),
  wasOverdue: boolean('was_overdue').notNull().default(false),
}, (t) => ({
  cycleIdx: index('idx_cycle_assignments_cycle').on(t.cycleId),
  historyIdx: index('idx_cycle_assignments_history').on(t.groupId, t.residentId, t.sectionId),
}));

export const swapRequests = table('swap_requests', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  groupId: integer('group_id').notNull(),
  cycleId: integer('cycle_id').notNull(),
  fromAssignmentId: integer('from_assignment_id').notNull(),
  toAssignmentId: integer('to_assignment_id'),
  fromResidentId: integer('from_resident_id').notNull(),
  toResidentId: integer('to_resident_id').notNull(),
  status: text('status').notNull().default('pending'), // 'pending' | 'accepted' | 'declined' | 'cancelled'
  messageId: integer('message_id'),
  createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
}, (t) => ({
  cycleStatusIdx: index('idx_swap_requests_cycle_status').on(t.cycleId, t.status),
}));

export const purchaseRules = table('purchase_rules', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  groupId: integer('group_id').notNull(),
  itemName: text('item_name').notNull(),
  notes: text('notes'),
  assignMode: text('assign_mode').notNull().default('auto_rotate'), // 'auto_rotate' | 'pinned' | 'open'
  pinnedResidentId: integer('pinned_resident_id'),
  cadenceType: text('cadence_type').notNull().default('every_n_days'), // 'every_n_days' | 'every_n_cycles'
  cadenceInterval: integer('cadence_interval').notNull().default(14),
  cyclesUntilDue: integer('cycles_until_due').notNull().default(1),
  nextDueAt: integer('next_due_at'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
}, (t) => ({
  groupActiveIdx: index('idx_purchase_rules_group_active').on(t.groupId, t.isActive),
}));

export const purchases = table('purchases', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  groupId: integer('group_id').notNull(),
  ruleId: integer('rule_id'),
  cycleId: integer('cycle_id'),
  itemName: text('item_name').notNull(),
  notes: text('notes'),
  assignMode: text('assign_mode').notNull().default('auto_rotate'), // 'auto_rotate' | 'pinned' | 'open'
  assignedResidentId: integer('assigned_resident_id'),
  dueAt: integer('due_at'),
  scheduleForNextCycle: boolean('schedule_for_next_cycle').notNull().default(false),
  status: text('status').notNull().default('pending'), // 'pending' | 'bought' | 'cancelled'
  boughtAt: integer('bought_at'),
  boughtByResidentId: integer('bought_by_resident_id'),
  costAmount: real('cost_amount'),
  currency: text('currency'),
  receiptFileId: text('receipt_file_id'),
  reimburseStatus: text('reimburse_status').notNull().default('none'), // 'none' | 'requested' | 'compensated'
  reimbursePayerResidentId: integer('reimburse_payer_resident_id'),
  reimburseRequestedAt: integer('reimburse_requested_at'),
  reimbursePaidAt: integer('reimburse_paid_at'),
  reimburseMessageId: integer('reimburse_message_id'),
  groupMessageId: integer('group_message_id'),
  createdByTgId: integer('created_by_tg_id'),
  createdAt: integer('created_at').notNull().default(sql`(unixepoch())`),
}, (t) => ({
  groupStatusIdx: index('idx_purchases_group_status').on(t.groupId, t.status),
}));
