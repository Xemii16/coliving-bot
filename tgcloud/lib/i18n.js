export const STRINGS = {
  en: {
    // Common
    back: '« Back',
    cancel: '✖ Cancel',
    cancelled: 'Cancelled.',
    skip: '⏭ Skip',
    done: '✅ Done',
    yes: 'Yes',
    no: 'No',
    none: 'None',
    not_admin: 'Only group admins can do this.',
    group_only: 'This command works inside a coliving group chat.',
    group_not_found: 'Group not found. Run /setup in your coliving group first.',
    error_generic: 'Something went wrong. Please try again.',
    saved: 'Saved!',
    deleted: 'Deleted.',

    // Days of week (0=Sun..6=Sat)
    dow_0: 'Sun',
    dow_1: 'Mon',
    dow_2: 'Tue',
    dow_3: 'Wed',
    dow_4: 'Thu',
    dow_5: 'Fri',
    dow_6: 'Sat',

    // Mode & status labels
    mode_shift: 'Shift by N',
    mode_smart_random: 'Smart Random',
    mode_auto_balance: 'Auto-Balance',

    cadence_manual: 'Manual only',
    cadence_weekly: 'Weekly',
    cadence_biweekly: 'Bi-weekly',
    cadence_every_n_days: 'Every {days} days',

    verify_trust_admin: 'Trust + Admin Check-off',

    status_active: 'Active',
    status_paused: 'Paused',
    status_discovered: 'Discovered',

    assign_auto_rotate: 'Auto-rotate',
    assign_pinned: 'Pinned',
    assign_open: 'Open (claim)',

    reimburse_none: 'No reimbursement',
    reimburse_requested: 'Pending compensation',
    reimburse_compensated: 'Compensated',

    // Onboarding / help
    welcome_group:
      '👋 <b>Hi, I am your Coliving Cleaning &amp; Purchases Bot!</b>\n\n' +
      '• Residents: tap <b>Join Roster</b> below (or send /join) to enter the schedule.\n' +
      '• Admins: tap <b>Open Admin Panel</b> (or send /admin) to configure rooms, rotation, special cleanings, purchases &amp; joint fund.',
    welcome_dm:
      '👋 <b>Coliving Bot Admin Panel</b>\n\n' +
      'Add me to your coliving group chat and run /admin there, or pick one of your managed groups below:',
    no_managed_groups:
      'No managed groups found yet. Add me to your coliving group and run /admin inside it.',
    pick_group: 'Select a coliving group to manage:',
    open_admin_btn: '⚙️ Open Admin Panel',
    open_admin_prompt: 'Admins can configure this coliving privately in DM:',
    open_mini_app_btn: '📱 Open Mini App',
    mini_app_menu_btn: 'Coliving Hub',
    open_mini_app_dm_prompt: '📱 Open the Coliving Hub Mini App to manage tasks, swaps, purchases, and admin settings:',
    join_roster_btn: '🙋 Join Roster',
    join_success: '✅ {name} joined the cleaning roster!',
    join_already: '{name}, you are already in the cleaning roster.',
    help_text:
      '<b>Coliving Bot Commands</b>\n\n' +
      '/app — Open the Mini App (in DM)\n' +
      '/join — Join the cleaning roster\n' +
      '/schedule — Show the current cleaning schedule\n' +
      '/my — Show your cleaning duties &amp; purchases\n' +
      '/buy <i>item</i> — Add a coliving purchase\n' +
      '/purchases — Show pending purchases &amp; reimbursements\n' +
      '/stats — Show cleaning &amp; purchase stats\n' +
      '/admin — Open the private Admin Panel (admins only)\n' +
      '/setup — Register or refresh this group\n' +
      '/help — Show this message',

    // Schedule card
    schedule_preview_header: '👀 <b>Schedule Preview (Cycle #{num})</b>',
    schedule_header: '🧹 <b>Cleaning Schedule — Cycle #{num}</b>',
    schedule_mode_line: '🔄 Rotation: <b>{mode}</b>',
    schedule_deadline_line: '⏰ Deadline: <b>{deadline}</b>',
    schedule_progress_line: '📊 Progress: <b>{done}/{total}</b> done',
    schedule_rest_header: '😌 <b>Resting this cycle:</b> {names}',
    schedule_shortfall_note: '⚠️ Fewer active residents than slots — some people got more than one slot.',
    schedule_purchases_header: '🛒 <b>Purchases for this cycle:</b>',
    schedule_special_badge: '✨ Special',
    schedule_done_by_admin: 'checked off by admin',
    schedule_redo: 'needs redo',
    schedule_no_active: 'No active cleaning schedule yet. An admin can generate one from /admin.',
    schedule_no_residents: 'No active residents in the roster yet. Add people or tap Join Roster.',
    schedule_no_sections: 'No active cleaning sections configured yet. Add rooms/sections in /admin.',

    // Schedule buttons
    btn_my_tasks: '✅ My Tasks',
    btn_swap: '🔄 Swap',
    btn_admin_checkoff: '👑 Admin Check-off',
    btn_mark_done: '✅ Mark Done',
    btn_accept_swap: '✅ Accept Swap',
    btn_decline_swap: '❌ Decline',

    // Resident actions
    my_empty: 'You have no pending cleaning duties or purchases right now. 🎉',
    my_header: '📋 <b>Your Tasks</b>',
    my_cleaning_header: '🧹 <b>Cleaning:</b>',
    my_purchases_header: '🛒 <b>Purchases:</b>',
    task_marked_done: '✅ Marked <b>{section}</b> as done!',
    task_marked_done_admin: '✅ Marked <b>{section}</b> done (by admin).',
    task_marked_redo: '🔄 Marked <b>{section}</b> as needs redo.',
    task_marked_pending: '⬜ Reset <b>{section}</b> to pending.',
    task_not_yours: 'This task is not assigned to you.',
    dm_sent_my: '📋 Sent your tasks to DM!',
    dm_sent_checkoff: '👑 Check-off menu sent to DM!',
    dm_sent_swap: '🔄 Swap menu sent to DM!',
    dm_sent_buyer_picker: '👤 Resident list sent to DM!',
    dm_start_required_alert: 'Start a private chat with @{bot} first so I can message you privately without spamming the group.',
    dm_open_bot_prompt: '💬 Open the bot in DM to continue:',
    dm_open_bot_btn: '💬 Open in DM',
    swap_sent_to_target: '✅ Swap request sent to {to}!',
    swap_request_dm_header:
      '🔄 <b>Duty Swap Request — {title}</b>\n' +
      '{from} wants to swap <b>{section}</b> with you{targetSection}.',
    task_not_found: 'Task not found.',
    admin_checkoff_title: '👑 <b>Admin Check-off — Cycle #{num}</b>\nTap a task to cycle: ⬜ Pending → ✅ Done → 🔄 Redo',
    admin_checkoff_empty: 'No assignments in the current cycle.',
    no_active_cycle: 'There is no active cleaning cycle right now.',

    // Swap flow
    swap_pick_from: '🔄 Which of your tasks do you want to swap?',
    swap_no_tasks: 'You have no pending tasks to swap in this cycle.',
    swap_pick_to: '🔄 Who do you want to swap <b>{section}</b> with?',
    swap_no_targets: 'No other active residents available to swap with.',
    swap_request_msg:
      '🔄 <b>Duty Swap Request</b>\n' +
      '{from} wants to swap <b>{section}</b> with {to}{targetSection}.',
    swap_target_section_part: ' (their task: <b>{targetSection}</b>)',
    swap_cover_part: ' (ask to cover as an extra task)',
    swap_cover_suffix: 'cover',
    swap_pick_mode: '🔄 How do you want to exchange <b>{section}</b> with {to}?',
    btn_swap_trade: '🔄 Trade with {targetSection}',
    btn_swap_cover: '🤝 Give task (ask to cover)',
    swap_already_done: 'This task is already marked done and cannot be swapped.',
    swap_accepted_msg: '✅ Swap accepted! {from} and {to} swapped duties.',
    swap_accepted_trade_msg:
      '✅ Swap accepted!\n• {to} now has: <b>{fromSection}</b>\n• {from} now has: <b>{toSection}</b>',
    swap_accepted_cover_msg:
      '✅ Cover accepted! {to} took over <b>{fromSection}</b> from {from}.',
    swap_declined_msg: '❌ Swap declined by {to}.',
    swap_only_target: 'Only {to} (or an admin) can respond to this swap request.',
    swap_already_resolved: 'This swap request is already resolved.',

    // Reminders
    mid_reminder_dm:
      '🧹 <b>Gentle Check-in — {title} (Cycle #{num})</b>\n' +
      'We are halfway to the deadline (<b>{deadline}</b>).\n' +
      'Your open section(s):\n{list}\n\n' +
      '<i>Tap below whenever you are done!</i>',
    pre_reminder_dm:
      '⏰ <b>Upcoming Deadline — {title} (Cycle #{num})</b>\n' +
      'Due: <b>{deadline}</b>\n' +
      'Still open:\n{list}\n\n' +
      '<i>Already cleaned? Tap Done below so the group knows.</i>',
    last_call_msg:
      '⏳ <b>Final Call Before Next Schedule — Cycle #{num}</b>\n' +
      'New schedule starts at <b>{deadline}</b>. Still open:\n{list}\n\n' +
      '<i>If you already cleaned and forgot to tap Done, an admin can check it off in DM via /admin.</i>',
    reminder_msg:
      '⏰ <b>Cleaning Reminder — Cycle #{num}</b>\n' +
      'Deadline: <b>{deadline}</b>\n' +
      'Still pending:\n{list}',
    overdue_msg:
      '⚠️ <b>Overdue Cleaning — Cycle #{num}</b>\n' +
      'The deadline has passed. Still marked pending:\n{list}\n\n' +
      '<i>If you already cleaned and forgot to tap Done, an admin can check it off in DM via /admin.</i>',

    // Purchases & Joint Fund
    purchase_header: '🛒 <b>Coliving Purchase: {item}</b>',
    purchase_notes: '📝 {notes}',
    purchase_assigned: '👤 Assigned to: {name}',
    purchase_open: '👤 Assigned to: <i>Open — anyone can claim</i>',
    purchase_due: '📅 Due: <b>{due}</b>',
    purchase_bought: '✅ Bought by {name}',
    purchase_cost: '💵 Cost: <b>{amount} {currency}</b>',
    purchase_receipt_yes: '🧾 Receipt attached',
    purchase_reimb_requested: '💰 <b>Joint fund compensation requested</b> from {payer}',
    purchase_reimb_compensated: '💸 <b>Compensated from joint fund</b> ({amount} {currency})',
    purchase_reimb_payer_any: 'Treasurer / any admin',
    purchase_disabled: 'Resident purchase requests are disabled by admin.',
    purchase_usage: 'Usage: <code>/buy item name</code>',
    purchase_list_header: '🛒 <b>Coliving Purchases</b>',
    purchase_list_empty: 'No pending purchases or unpaid reimbursements! ✨',
    purchase_unpaid_header: '💰 <b>Unpaid Joint Fund Reimbursements:</b>',
    btn_claim_purchase: "🛒 I'll buy it",
    btn_mark_bought: '✅ Bought',
    btn_choose_buyer: '👤 Choose Buyer',
    btn_enter_cost_dm: '💵 Enter cost (DM)',
    btn_request_reimb: '💰 Request Joint Fund',
    btn_mark_compensated: '💸 Mark Compensated',
    btn_no_reimb_needed: '✅ No reimbursement needed',
    purchase_claimed: '🛒 {name} claimed <b>{item}</b>.',
    purchase_pick_buyer: '👤 <b>{title}</b>\nWho should buy <b>{item}</b>?',
    purchase_reassigned_ok: '✅ Assigned <b>{item}</b> to {name}!',
    purchase_reassigned_open: '✅ <b>{item}</b> is now open for anyone to claim.',
    purchase_assigned_dm_notify: '🛒 <b>{title}</b>\n{by} assigned you to buy <b>{item}</b>.',
    purchase_already_bought: 'This purchase is already marked as bought.',
    purchase_cost_prompt:
      '💵 Reply to this message with the cost of <b>{item}</b> in <b>{currency}</b> (e.g. <code>250</code>).\n' +
      'You can also attach a receipt photo with the cost as caption — or tap <b>Skip</b>.',
    purchase_cost_prompt_dm:
      '💵 <b>{title}</b>\nSend the cost of <b>{item}</b> in <b>{currency}</b> (e.g. <code>250</code>).\n' +
      'You can also send a receipt photo with the cost as caption — or tap <b>Skip</b>.',
    purchase_bought_check_dm: '✅ Marked bought! Check your DM with the bot to enter the cost.',
    purchase_bought_open_dm_btn: '✅ Marked bought! Tap "💵 Enter cost (DM)" on the purchase card to enter the amount privately.',
    purchase_reimb_posted_group: '✅ Reimbursement request posted to <b>{title}</b>!',
    purchase_cost_invalid: 'Please send a valid number (for example: <code>150</code> or <code>99.50</code>), or tap Skip.',
    purchase_cost_saved: '✅ Saved cost: <b>{amount} {currency}</b> for <b>{item}</b>.\nNeed compensation from the joint fund?',
    purchase_reimb_sent:
      '💰 <b>Joint Fund Reimbursement Request</b>\n' +
      'Item: <b>{item}</b>\n' +
      'Buyer: {buyer}\n' +
      'Amount: <b>{amount} {currency}</b>\n' +
      'Joint fund: {payer}',
    purchase_compensated_done: '💸 Marked <b>{item}</b> as compensated!',
    purchase_not_allowed: 'Only the buyer, suggested payer, or an admin can do this.',

    // Stats
    stats_header: '📊 <b>Coliving Stats</b>\nCycles completed/active: <b>{cycles}</b>\nUnpaid reimbursements: <b>{unpaid}</b>',
    stats_empty: 'No stats yet — generate your first schedule!',
    stats_row: '• <b>{name}</b>: {done}/{assigned} cleaned, {rests} rests, {overdue} overdue, {bought} bought',

    // Admin Dashboard
    adm_title:
      '⚙️ <b>Admin Panel — {title}</b>\n\n' +
      '👥 Active residents: <b>{residents}</b>\n' +
      '🏠 Active rooms: <b>{rooms}</b> ({sections} sections)\n' +
      '🔄 Rotation: <b>{rotation}</b>\n' +
      '📅 Cadence: <b>{cadence}</b>\n' +
      '⏭ Next auto-run: <b>{nextRun}</b>\n' +
      '✨ Special cleanings: <b>{specials}</b>\n' +
      '🛒 Pending purchases: <b>{purchases}</b> (unpaid: <b>{unpaid}</b>)',
    adm_btn_residents: '👥 Residents',
    adm_btn_sections: '🏠 Rooms',
    adm_btn_rotation: '🔄 Rotation',
    adm_btn_cadence: '📅 Schedule & Cadence',
    adm_btn_specials: '✨ Special Cleanings',
    adm_btn_purchases: '🛒 Purchases & Fund',
    adm_btn_verify: '✅ Check-off & Stats',
    adm_btn_lang: '🌐 Language: EN',
    adm_btn_preview: '👀 Preview Next',
    adm_btn_generate: '🚀 Generate & Post',
    adm_generated_ok: '✅ Schedule generated and posted to <b>{title}</b>!',

    // Admin: Residents
    adm_res_title: '👥 <b>Residents — {title}</b>\nTap a resident to manage. Order is used by Shift rotation.',
    adm_res_empty: 'No residents yet. Post the Join button or add one manually.',
    adm_res_add: '➕ Add Manual Resident',
    adm_res_post_join: '📣 Post Join Button',
    adm_res_join_posted: 'Join button posted to the group!',
    adm_res_detail:
      '👤 <b>{name}</b> (#{id})\n' +
      'Status: <b>{status}</b>\n' +
      'Telegram: <b>{tg}</b>\n' +
      'Number / tag: <b>{number}</b>\n' +
      'Delegated bot admin: <b>{botAdmin}</b>',
    adm_res_toggle_pause: '⏸ Pause / Resume',
    adm_res_approve: '✅ Add to Active',
    adm_res_set_number: '🔢 Set Number / Tag',
    adm_res_up: '⬆️ Move Up',
    adm_res_down: '⬇️ Move Down',
    adm_res_toggle_admin: '👑 Toggle Bot Admin',
    adm_res_remove: '🗑 Remove',
    adm_wiz_res_name: 'Send the resident’s name (optionally with number/tag after <code>|</code>, e.g. <code>Olena | +380991234567</code> or <code>Olena | Room 4</code>), or /cancel:',
    adm_wiz_res_number: 'Send a number or short tag for <b>{name}</b> (e.g. <code>+380991234567</code>, <code>Room 4</code>, or <code>-</code> to clear), or /cancel:',

    // Admin: Rooms & Sections
    adm_room_title: '🏠 <b>Rooms — {title}</b>\nTap a room to manage its cleaning sections (1 person per section).',
    adm_room_empty: 'No rooms yet. Tap Add Room to create one.',
    adm_room_add: '➕ Add Room',
    adm_room_detail: '🏠 <b>{name}</b>\nActive: <b>{active}</b>\nSections: <b>{count}</b>',
    adm_room_no_sections: '<i>No sections in this room yet. Tap Add Section.</i>',
    adm_room_rename: '✏️ Rename Room',
    adm_room_delete: '🗑 Delete Room',
    adm_wiz_room_name: 'Send the room name (e.g. <code>Kitchen</code> or <code>Bathroom</code>), or /cancel:',
    adm_sec_title: '🧹 <b>Sections</b>\nEach section is assigned to 1 person.',
    adm_sec_empty: 'No sections yet. Tap Add Section to create one.',
    adm_sec_add: '➕ Add Section',
    adm_sec_detail:
      '🧹 <b>{name}</b>\n' +
      'Room: <b>{room}</b>\n' +
      'Active: <b>{active}</b>\n' +
      'Assigned to: <b>1 person</b>',
    adm_sec_rename: '✏️ Rename',
    adm_sec_up: '⬆️ Up',
    adm_sec_down: '⬇️ Down',
    adm_sec_toggle: '👁 Toggle Active',
    adm_sec_delete: '🗑 Delete',
    adm_wiz_sec_name: 'Send the cleaning section name (e.g. <code>Floor &amp; Sink</code>), or /cancel:',

    // Admin: Rotation
    adm_rot_title:
      '🔄 <b>Rotation Settings</b>\n\n' +
      'Mode: <b>{mode}</b>\n' +
      'Shift step: <b>{step}</b>\n' +
      'Current offset: <b>{offset}</b>\n\n' +
      '• <b>Shift by N</b>: moves everyone forward by N slots each cycle.\n' +
      '• <b>Smart Random</b>: shuffles while avoiding back-to-back repeats.\n' +
      '• <b>Auto-Balance</b>: assigns people to rooms they have not cleaned longest.',
    adm_rot_step_minus: '➖ Step',
    adm_rot_step_plus: '➕ Step',
    adm_rot_reset_offset: '🔁 Reset Offset (0)',

    // Admin: Cadence
    deadline_next_schedule: 'Until next schedule',
    deadline_next_schedule_fallback: '{hours}h after posting (set cadence for next schedule)',
    deadline_fixed_hours: '{hours}h after posting',
    adm_cad_dl_mode: '⏳ Deadline mode',
    adm_cad_title:
      '📅 <b>Schedule &amp; Cadence</b>\n\n' +
      'Cadence: <b>{cadence}</b>\n' +
      'Day: <b>{dow}</b> | Hour: <b>{hour}:00</b>\n' +
      'Timezone: <b>{tz}</b>\n' +
      'Next auto-run: <b>{nextRun}</b>\n' +
      'Deadline: <b>{deadline}</b>\n' +
      'Pre-deadline DM: <b>{reminder}h</b> before deadline\n' +
      'Final group ping: <b>{overdue}</b>\n' +
      '<i>Smart reminders run only 09:00–21:00 local time and DM residents first.</i>',
    adm_cad_dow: '📆 Day',
    adm_cad_hour_minus: '➖ Hour',
    adm_cad_hour_plus: '➕ Hour',
    adm_cad_days_minus: '➖ Days',
    adm_cad_days_plus: '➕ Days',
    adm_cad_tz: '🌍 Timezone',
    adm_cad_dl_minus: '➖ Deadline',
    adm_cad_dl_plus: '➕ Deadline',
    adm_cad_rem_minus: '➖ Reminder',
    adm_cad_rem_plus: '➕ Reminder',
    adm_cad_overdue_toggle: '🔔 Toggle Overdue Ping',
    adm_cad_tz_title: '🌍 Select a timezone or send a custom IANA name:',
    adm_cad_tz_custom: '✏️ Custom Timezone',
    adm_wiz_tz: 'Send an IANA timezone (e.g. <code>Europe/Kyiv</code>, <code>America/New_York</code>), or /cancel:',
    adm_wiz_tz_invalid: 'Invalid timezone name. Try e.g. <code>Europe/Kyiv</code> or <code>UTC</code>.',

    // Admin: Special Cleanings
    adm_sp_title: '✨ <b>Special Cleanings</b>\nQueue one-off cleanings for the next schedule or repeating every N cycles.',
    adm_sp_empty: 'No special cleanings queued.',
    adm_sp_add: '➕ Add Special Cleaning',
    adm_sp_standalone: 'Standalone slot',
    adm_sp_attached: 'Attached to: {name}',
    adm_sp_oneoff: 'Next cycle only',
    adm_sp_repeat: 'Every {n} cycle(s) (due in {due})',
    adm_sp_auto: 'Auto-assign',
    adm_sp_pinned: 'Pinned: {name}',
    adm_wiz_sp_title: 'Send the special cleaning title (e.g. <code>Clean fridge &amp; oven</code>), or /cancel:',
    adm_wiz_sp_target: 'Should this be a standalone slot or attached to an existing section?',
    adm_wiz_sp_repeat: 'Repeat schedule for <b>{title}</b>:',
    adm_wiz_sp_repeat_custom: 'Every N cycles (custom)',
    adm_wiz_sp_repeat_num: 'Send repeat interval in cycles (e.g. <code>4</code> for every 4th cycle), or /cancel:',
    adm_wiz_sp_assign: 'Who should do <b>{title}</b>?',

    // Admin: Purchases & Joint Fund
    adm_pur_title:
      '🛒 <b>Purchases &amp; Joint Fund</b>\n\n' +
      'Joint Fund Treasurer: <b>{treasurer}</b>\n' +
      'Currency: <b>{currency}</b>\n' +
      'Residents can /buy: <b>{allowBuy}</b>\n' +
      'Recurring rules: <b>{rules}</b>\n' +
      'Pending items: <b>{pending}</b>\n' +
      'Unpaid reimbursements: <b>{unpaid}</b>',
    adm_pur_add: '➕ Add Purchase / Rule',
    adm_pur_list: '📋 View Pending & Unpaid',
    adm_pur_rules: '🔁 Recurring Rules',
    adm_pur_treasurer: '💰 Set Treasurer',
    adm_pur_currency: '💱 Currency',
    adm_pur_toggle_buy: '🙋 Toggle Resident /buy',
    adm_pur_treasurer_title: '💰 Select the Joint Fund Treasurer (default payer for reimbursements):',
    adm_pur_treasurer_none: 'None (notify any admin)',
    adm_pur_currency_title: '💱 Select currency or enter custom code:',
    adm_pur_currency_custom: '✏️ Custom',
    adm_wiz_currency: 'Send currency code (e.g. <code>UAH</code>, <code>EUR</code>, <code>PLN</code>), or /cancel:',
    adm_wiz_pur_item: 'Send the item name (e.g. <code>Dish soap &amp; sponges</code>), or /cancel:',
    adm_wiz_pur_timing: 'When should <b>{item}</b> be scheduled?',
    adm_pur_t_now: 'Post now (one-off)',
    adm_pur_t_days: 'Recurring (every N days)',
    adm_wiz_pur_interval_days: 'Repeat every how many days? Send a number (1–365), or /cancel:',
    adm_wiz_pur_assign: 'How should <b>{item}</b> be assigned?',
    adm_pur_added_now: '✅ Purchase created and posted to the group!',
    adm_pur_added_rule: '✅ Recurring purchase rule created!',
    adm_pur_rules_title: '🔁 <b>Recurring Purchase Rules</b>\nTap to delete a rule:',
    adm_pur_rules_empty: 'No recurring purchase rules yet.',
    adm_pur_pending_title: '📋 <b>Pending Purchases &amp; Unpaid Reimbursements</b>',
    adm_pur_pending_empty: 'Nothing pending or unpaid! ✨',

    // Admin: Check-off & Stats
    adm_ver_title:
      '✅ <b>Check-off &amp; Stats</b>\n\n' +
      'Residents mark their own sections Done (trust mode). Admins can also check off any task directly if someone forgot to tap Done, or mark it as needs redo.',
    adm_ver_checkoff_now: '👑 Check-off Current Cycle',
    adm_ver_stats: '📊 View Stats',
  },

  uk: {
    // Common
    back: '« Назад',
    cancel: '✖ Скасувати',
    cancelled: 'Скасовано.',
    skip: '⏭ Пропустити',
    done: '✅ Готово',
    yes: 'Так',
    no: 'Ні',
    none: 'Немає',
    not_admin: 'Це можуть робити лише адміністратори групи.',
    group_only: 'Ця команда працює у груповому чаті колівингу.',
    group_not_found: 'Групу не знайдено. Спочатку виконайте /setup у групі.',
    error_generic: 'Щось пішло не так. Спробуйте ще раз.',
    saved: 'Збережено!',
    deleted: 'Видалено.',

    // Days of week (0=Sun..6=Sat)
    dow_0: 'Нд',
    dow_1: 'Пн',
    dow_2: 'Вт',
    dow_3: 'Ср',
    dow_4: 'Чт',
    dow_5: 'Пт',
    dow_6: 'Сб',

    // Mode & status labels
    mode_shift: 'Зсув на N',
    mode_smart_random: 'Розумний рандом',
    mode_auto_balance: 'Авто-баланс',

    cadence_manual: 'Тільки вручну',
    cadence_weekly: 'Щотижня',
    cadence_biweekly: 'Раз на 2 тижні',
    cadence_every_n_days: 'Кожні {days} дн.',

    verify_trust_admin: 'Довіра + відмітка адміна',

    status_active: 'Активний',
    status_paused: 'На паузі',
    status_discovered: 'Знайдено',

    assign_auto_rotate: 'Авто-ротація',
    assign_pinned: 'Закріплено',
    assign_open: 'Вільне (хто візьме)',

    reimburse_none: 'Без компенсації',
    reimburse_requested: 'Очікує компенсації',
    reimburse_compensated: 'Компенсовано',

    // Onboarding / help
    welcome_group:
      '👋 <b>Привіт! Я бот для графіків прибирання та покупок у колівингу!</b>\n\n' +
      '• Мешканці: натисніть <b>Приєднатися</b> нижче (або /join), щоб потрапити до графіка.\n' +
      '• Адміни: натисніть <b>Панель адміна</b> (або /admin), щоб налаштувати зони, ротацію, спецприбирання, покупки та спільну касу.',
    welcome_dm:
      '👋 <b>Панель адміна Coliving Bot</b>\n\n' +
      'Додайте мене до групового чату колівингу та виконайте там /admin, або оберіть групу нижче:',
    no_managed_groups:
      'Керованих груп поки не знайдено. Додайте мене до групи та надішліть там /admin.',
    pick_group: 'Оберіть групу колівингу:',
    open_admin_btn: '⚙️ Панель адміна',
    open_admin_prompt: 'Адміністратори можуть налаштувати колівинг приватно в особистих:',
    open_mini_app_btn: '📱 Відкрити Mini App',
    mini_app_menu_btn: 'Coliving Hub',
    open_mini_app_dm_prompt: '📱 Відкрийте Coliving Hub Mini App, щоб керувати завданнями, обмінами, покупками та налаштуваннями:',
    join_roster_btn: '🙋 Приєднатися',
    join_success: '✅ {name} додано до списку прибирання!',
    join_already: '{name}, ви вже у списку прибирання.',
    help_text:
      '<b>Команди Coliving Bot</b>\n\n' +
      '/app — Відкрити Mini App (в особистих)\n' +
      '/join — Приєднатися до списку прибирання\n' +
      '/schedule — Показати поточний графік\n' +
      '/my — Ваші завдання та покупки\n' +
      '/buy <i>товар</i> — Додати покупку для колівингу\n' +
      '/purchases — Список покупок і компенсацій\n' +
      '/stats — Статистика прибирань та покупок\n' +
      '/admin — Відкрити панель адміна (для адмінів)\n' +
      '/setup — Зареєструвати / оновити цю групу\n' +
      '/help — Показати цю довідку',

    // Schedule card
    schedule_preview_header: '👀 <b>Попередній перегляд (Цикл #{num})</b>',
    schedule_header: '🧹 <b>Графік прибирання — Цикл #{num}</b>',
    schedule_mode_line: '🔄 Ротація: <b>{mode}</b>',
    schedule_deadline_line: '⏰ Дедлайн: <b>{deadline}</b>',
    schedule_progress_line: '📊 Прогрес: <b>{done}/{total}</b> виконано',
    schedule_rest_header: '😌 <b>Відпочивають цього циклу:</b> {names}',
    schedule_shortfall_note: '⚠️ Активних мешканців менше, ніж слотів — дехто отримав більше одного завдання.',
    schedule_purchases_header: '🛒 <b>Покупки на цей цикл:</b>',
    schedule_special_badge: '✨ Спец',
    schedule_done_by_admin: 'відмітив адмін',
    schedule_redo: 'потрібно доробити',
    schedule_no_active: 'Активного графіка ще немає. Адмін може згенерувати його через /admin.',
    schedule_no_residents: 'У списку немає активних мешканців. Додайте людей або натисніть Приєднатися.',
    schedule_no_sections: 'Не налаштовано жодної зони прибирання. Додайте кімнати/зони у /admin.',

    // Schedule buttons
    btn_my_tasks: '✅ Мої завдання',
    btn_swap: '🔄 Обмін',
    btn_admin_checkoff: '👑 Відмітка адміна',
    btn_mark_done: '✅ Виконано',
    btn_accept_swap: '✅ Прийняти',
    btn_decline_swap: '❌ Відхилити',

    // Resident actions
    my_empty: 'У вас зараз немає активних прибирань чи покупок. 🎉',
    my_header: '📋 <b>Ваші завдання</b>',
    my_cleaning_header: '🧹 <b>Прибирання:</b>',
    my_purchases_header: '🛒 <b>Покупки:</b>',
    task_marked_done: '✅ Позначено <b>{section}</b> як виконане!',
    task_marked_done_admin: '✅ Адмін позначив <b>{section}</b> як виконане.',
    task_marked_redo: '🔄 <b>{section}</b> позначено як «потрібно доробити».',
    task_marked_pending: '⬜ <b>{section}</b> повернуто в очікування.',
    task_not_yours: 'Це завдання призначено не вам.',
    dm_sent_my: '📋 Ваші завдання надіслано в особисті!',
    dm_sent_checkoff: '👑 Меню відмітки надіслано в особисті!',
    dm_sent_swap: '🔄 Меню обміну надіслано в особисті!',
    dm_sent_buyer_picker: '👤 Список мешканців надіслано в особисті!',
    dm_start_required_alert: 'Спочатку запустіть особистий чат із @{bot}, щоб бот надсилав меню приватно без спаму в групі.',
    dm_open_bot_prompt: '💬 Відкрийте бота в особистих, щоб продовжити:',
    dm_open_bot_btn: '💬 Відкрити в особистих',
    swap_sent_to_target: '✅ Запит на обмін надіслано {to}!',
    swap_request_dm_header:
      '🔄 <b>Запит на обмін — {title}</b>\n' +
      '{from} пропонує обміняти <b>{section}</b> з вами{targetSection}.',
    task_not_found: 'Завдання не знайдено.',
    admin_checkoff_title: '👑 <b>Відмітка адміна — Цикл #{num}</b>\nНатискайте для перемикання: ⬜ Очікує → ✅ Виконано → 🔄 Доробити',
    admin_checkoff_empty: 'У поточному циклі немає призначень.',
    no_active_cycle: 'Зараз немає активного циклу прибирання.',

    // Swap flow
    swap_pick_from: '🔄 Яке своє завдання ви хочете обміняти?',
    swap_no_tasks: 'У вас немає невиконаних завдань для обміну.',
    swap_pick_to: '🔄 З ким хочете обміняти <b>{section}</b>?',
    swap_no_targets: 'Немає інших активних мешканців для обміну.',
    swap_request_msg:
      '🔄 <b>Запит на обмін чергуванням</b>\n' +
      '{from} пропонує обміняти <b>{section}</b> з {to}{targetSection}.',
    swap_target_section_part: ' (завдання: <b>{targetSection}</b>)',
    swap_cover_part: ' (передати як додаткове завдання)',
    swap_cover_suffix: 'підміна',
    swap_pick_mode: '🔄 Як ви хочете передати <b>{section}</b> для {to}?',
    btn_swap_trade: '🔄 Обміняти на {targetSection}',
    btn_swap_cover: '🤝 Передати (попросити підмінити)',
    swap_already_done: 'Це завдання вже виконано, його не можна обміняти.',
    swap_accepted_msg: '✅ Обмін прийнято! {from} і {to} обмінялися завданнями.',
    swap_accepted_trade_msg:
      '✅ Обмін прийнято!\n• {to} тепер прибирає: <b>{fromSection}</b>\n• {from} тепер прибирає: <b>{toSection}</b>',
    swap_accepted_cover_msg:
      '✅ Підміну прийнято! {to} забрав(ла) <b>{fromSection}</b> у {from}.',
    swap_declined_msg: '❌ {to} відхилив(ла) обмін.',
    swap_only_target: 'Тільки {to} (або адмін) може відповісти на цей запит.',
    swap_already_resolved: 'Цей запит на обмін уже закрито.',

    // Reminders
    mid_reminder_dm:
      '🧹 <b>Нагадування — {title} (Цикл #{num})</b>\n' +
      'Минула половина часу до дедлайну (<b>{deadline}</b>).\n' +
      'Ваші відкриті секції:\n{list}\n\n' +
      '<i>Натисніть кнопку нижче, коли приберете!</i>',
    pre_reminder_dm:
      '⏰ <b>Скоро дедлайн — {title} (Цикл #{num})</b>\n' +
      'До: <b>{deadline}</b>\n' +
      'Ще не позначено:\n{list}\n\n' +
      '<i>Вже прибрали? Натисніть «Виконано», щоб оновити графік.</i>',
    last_call_msg:
      '⏳ <b>Останнє нагадування перед новим графіком — Цикл #{num}</b>\n' +
      'Новий цикл стартує <b>{deadline}</b>. Ще відкрито:\n{list}\n\n' +
      '<i>Якщо вже прибрали й забули натиснути кнопку, адмін може відмітити в особистих через /admin.</i>',
    reminder_msg:
      '⏰ <b>Нагадування про прибирання — Цикл #{num}</b>\n' +
      'Дедлайн: <b>{deadline}</b>\n' +
      'Ще не позначено:\n{list}',
    overdue_msg:
      '⚠️ <b>Прострочене прибирання — Цикл #{num}</b>\n' +
      'Дедлайн минув. Ще не позначено:\n{list}\n\n' +
      '<i>Якщо ви вже прибрали й забули натиснути кнопку, адмін може відмітити в особистих через /admin.</i>',

    // Purchases & Joint Fund
    purchase_header: '🛒 <b>Покупка: {item}</b>',
    purchase_notes: '📝 {notes}',
    purchase_assigned: '👤 Відповідальний: {name}',
    purchase_open: '👤 Відповідальний: <i>Вільно — може взяти будь-хто</i>',
    purchase_due: '📅 До: <b>{due}</b>',
    purchase_bought: '✅ Купив(ла): {name}',
    purchase_cost: '💵 Вартість: <b>{amount} {currency}</b>',
    purchase_receipt_yes: '🧾 Чек додано',
    purchase_reimb_requested: '💰 <b>Запит компенсації зі спільної каси</b> → {payer}',
    purchase_reimb_compensated: '💸 <b>Компенсовано зі спільної каси</b> ({amount} {currency})',
    purchase_reimb_payer_any: 'Скарбник / будь-який адмін',
    purchase_disabled: 'Запити на покупки від мешканців вимкнено адміном.',
    purchase_usage: 'Використання: <code>/buy назва товару</code>',
    purchase_list_header: '🛒 <b>Покупки колівингу</b>',
    purchase_list_empty: 'Немає запланованих покупок чи неоплачених компенсацій! ✨',
    purchase_unpaid_header: '💰 <b>Очікують компенсації зі спільної каси:</b>',
    btn_claim_purchase: '🛒 Я куплю',
    btn_mark_bought: '✅ Куплено',
    btn_choose_buyer: '👤 Обрати покупця',
    btn_enter_cost_dm: '💵 Вказати суму (в особистих)',
    btn_request_reimb: '💰 Запитати з каси',
    btn_mark_compensated: '💸 Компенсовано',
    btn_no_reimb_needed: '✅ Компенсація не потрібна',
    purchase_claimed: '🛒 {name} взяв(ла) покупку <b>{item}</b>.',
    purchase_pick_buyer: '👤 <b>{title}</b>\nХто має купити <b>{item}</b>?',
    purchase_reassigned_ok: '✅ Покупку <b>{item}</b> призначено для {name}!',
    purchase_reassigned_open: '✅ Покупка <b>{item}</b> тепер вільна — може взяти будь-хто.',
    purchase_assigned_dm_notify: '🛒 <b>{title}</b>\n{by} попросив(ла) вас купити <b>{item}</b>.',
    purchase_already_bought: 'Ця покупка вже позначена як куплена.',
    purchase_cost_prompt:
      '💵 Дайте відповідь на це повідомлення сумою покупки <b>{item}</b> у <b>{currency}</b> (напр. <code>250</code>).\n' +
      'Можна додати фото чека з сумою в підписі — або натисніть <b>Пропустити</b>.',
    purchase_cost_prompt_dm:
      '💵 <b>{title}</b>\nНадішліть суму покупки <b>{item}</b> у <b>{currency}</b> (напр. <code>250</code>).\n' +
      'Можна надіслати фото чека з сумою в підписі — або натисніть <b>Пропустити</b>.',
    purchase_bought_check_dm: '✅ Позначено як куплено! Перевірте особисті з ботом, щоб ввести суму.',
    purchase_bought_open_dm_btn: '✅ Позначено як куплено! Натисніть «💵 Вказати суму (в особистих)» на картці покупки.',
    purchase_reimb_posted_group: '✅ Запит компенсації опубліковано в <b>{title}</b>!',
    purchase_cost_invalid: 'Введіть коректне число (наприклад: <code>150</code> або <code>99.50</code>) або натисніть Пропустити.',
    purchase_cost_saved: '✅ Збережено суму: <b>{amount} {currency}</b> для <b>{item}</b>.\nПотрібна компенсація зі спільної каси?',
    purchase_reimb_sent:
      '💰 <b>Запит компенсації зі спільної каси</b>\n' +
      'Товар: <b>{item}</b>\n' +
      'Купив(ла): {buyer}\n' +
      'Сума: <b>{amount} {currency}</b>\n' +
      'Спільна каса: {payer}',
    purchase_compensated_done: '💸 Позначено <b>{item}</b> як компенсовано!',
    purchase_not_allowed: 'Це може зробити лише покупець, запропонований платник або адмін.',

    // Stats
    stats_header: '📊 <b>Статистика колівингу</b>\nЦиклів (усього): <b>{cycles}</b>\nНеоплачених компенсацій: <b>{unpaid}</b>',
    stats_empty: 'Статистики ще немає — згенеруйте перший графік!',
    stats_row: '• <b>{name}</b>: {done}/{assigned} прибирань, {rests} відпочинків, {overdue} прострочень, {bought} покупок',

    // Admin Dashboard
    adm_title:
      '⚙️ <b>Панель адміна — {title}</b>\n\n' +
      '👥 Активні мешканці: <b>{residents}</b>\n' +
      '🏠 Активні кімнати: <b>{rooms}</b> ({sections} секцій)\n' +
      '🔄 Ротація: <b>{rotation}</b>\n' +
      '📅 Розклад: <b>{cadence}</b>\n' +
      '⏭ Наступний запуск: <b>{nextRun}</b>\n' +
      '✨ Спецприбирання: <b>{specials}</b>\n' +
      '🛒 Покупки в очікуванні: <b>{purchases}</b> (неоплач.: <b>{unpaid}</b>)',
    adm_btn_residents: '👥 Мешканці',
    adm_btn_sections: '🏠 Кімнати',
    adm_btn_rotation: '🔄 Ротація',
    adm_btn_cadence: '📅 Розклад і частота',
    adm_btn_specials: '✨ Спецприбирання',
    adm_btn_purchases: '🛒 Покупки й каса',
    adm_btn_verify: '✅ Відмітки й статистика',
    adm_btn_lang: '🌐 Мова: UK',
    adm_btn_preview: '👀 Переглянути',
    adm_btn_generate: '🚀 Згенерувати',
    adm_generated_ok: '✅ Графік згенеровано та надіслано у <b>{title}</b>!',

    // Admin: Residents
    adm_res_title: '👥 <b>Мешканці — {title}</b>\nНатисніть на людину для керування. Порядок використовується для «Зсув на N».',
    adm_res_empty: 'Мешканців ще немає. Надішліть кнопку Приєднатися або додайте вручну.',
    adm_res_add: '➕ Додати вручну',
    adm_res_post_join: '📣 Кнопка в групу',
    adm_res_join_posted: 'Кнопку «Приєднатися» надіслано в групу!',
    adm_res_detail:
      '👤 <b>{name}</b> (#{id})\n' +
      'Статус: <b>{status}</b>\n' +
      'Telegram: <b>{tg}</b>\n' +
      'Номер / тег: <b>{number}</b>\n' +
      'Делегований адмін бота: <b>{botAdmin}</b>',
    adm_res_toggle_pause: '⏸ Пауза / Активувати',
    adm_res_approve: '✅ Додати в активні',
    adm_res_set_number: '🔢 Номер / тег',
    adm_res_up: '⬆️ Вище',
    adm_res_down: '⬇️ Нижче',
    adm_res_toggle_admin: '👑 Адмін бота',
    adm_res_remove: '🗑 Видалити',
    adm_wiz_res_name: 'Надішліть імʼя мешканця (за бажанням через <code>|</code> додайте номер/тег, напр. <code>Олена | +380991234567</code> або <code>Олена | Кімната 4</code>) або /cancel:',
    adm_wiz_res_number: 'Надішліть номер або короткий тег для <b>{name}</b> (напр. <code>+380991234567</code>, <code>Кімната 4</code> або <code>-</code>, щоб очистити) або /cancel:',

    // Admin: Rooms & Sections
    adm_room_title: '🏠 <b>Кімнати — {title}</b>\nНатисніть на кімнату, щоб керувати її секціями (1 секція = 1 людина).',
    adm_room_empty: 'Кімнат ще немає. Натисніть «Додати кімнату».',
    adm_room_add: '➕ Додати кімнату',
    adm_room_detail: '🏠 <b>{name}</b>\nАктивна: <b>{active}</b>\nСекцій: <b>{count}</b>',
    adm_room_no_sections: '<i>У цій кімнаті ще немає секцій. Натисніть «Додати секцію».</i>',
    adm_room_rename: '✏️ Перейменувати кімнату',
    adm_room_delete: '🗑 Видалити кімнату',
    adm_wiz_room_name: 'Надішліть назву кімнати (напр. <code>Кухня</code> або <code>Ванна</code>) або /cancel:',
    adm_sec_title: '🧹 <b>Секції</b>\nКожна секція призначається 1 людині.',
    adm_sec_empty: 'Секцій ще немає. Натисніть «Додати секцію».',
    adm_sec_add: '➕ Додати секцію',
    adm_sec_detail:
      '🧹 <b>{name}</b>\n' +
      'Кімната: <b>{room}</b>\n' +
      'Активна: <b>{active}</b>\n' +
      'Людей: <b>1</b>',
    adm_sec_rename: '✏️ Перейменувати',
    adm_sec_up: '⬆️ Вище',
    adm_sec_down: '⬇️ Нижче',
    adm_sec_toggle: '👁 Увімк/Вимк',
    adm_sec_delete: '🗑 Видалити',
    adm_wiz_sec_name: 'Надішліть назву секції прибирання (напр. <code>Підлога та мийка</code>) або /cancel:',

    // Admin: Rotation
    adm_rot_title:
      '🔄 <b>Налаштування ротації</b>\n\n' +
      'Режим: <b>{mode}</b>\n' +
      'Крок зсуву: <b>{step}</b>\n' +
      'Поточний зсув: <b>{offset}</b>\n\n' +
      '• <b>Зсув на N</b>: щоциклу зміщує всіх на N слотів.\n' +
      '• <b>Розумний рандом</b>: перемішує, уникаючи повторів поспіль.\n' +
      '• <b>Авто-баланс</b>: призначає людей на зони, які вони найдовше не прибирали.',
    adm_rot_step_minus: '➖ Крок',
    adm_rot_step_plus: '➕ Крок',
    adm_rot_reset_offset: '🔁 Скинути зсув (0)',

    // Admin: Cadence
    deadline_next_schedule: 'До наступного графіка',
    deadline_next_schedule_fallback: '{hours} год після публікації (налаштуйте авто-розклад)',
    deadline_fixed_hours: '{hours} год після публікації',
    adm_cad_dl_mode: '⏳ Режим дедлайну',
    adm_cad_title:
      '📅 <b>Розклад і частота</b>\n\n' +
      'Частота: <b>{cadence}</b>\n' +
      'День: <b>{dow}</b> | Година: <b>{hour}:00</b>\n' +
      'Часовий пояс: <b>{tz}</b>\n' +
      'Наступний запуск: <b>{nextRun}</b>\n' +
      'Дедлайн: <b>{deadline}</b>\n' +
      'Нагадування в особисті: за <b>{reminder} год</b>\n' +
      'Фінальний пінг у групі: <b>{overdue}</b>\n' +
      '<i>Розумні нагадування працюють лише з 09:00 до 21:00 і спочатку пишуть в особисті.</i>',
    adm_cad_dow: '📆 День',
    adm_cad_hour_minus: '➖ Година',
    adm_cad_hour_plus: '➕ Година',
    adm_cad_days_minus: '➖ Днів',
    adm_cad_days_plus: '➕ Днів',
    adm_cad_tz: '🌍 Часовий пояс',
    adm_cad_dl_minus: '➖ Дедлайн',
    adm_cad_dl_plus: '➕ Дедлайн',
    adm_cad_rem_minus: '➖ Нагадув.',
    adm_cad_rem_plus: '➕ Нагадув.',
    adm_cad_overdue_toggle: '🔔 Прострочення',
    adm_cad_tz_title: '🌍 Оберіть часовий пояс або надішліть свій IANA:',
    adm_cad_tz_custom: '✏️ Свій пояс',
    adm_wiz_tz: 'Надішліть назву поясу IANA (напр. <code>Europe/Kyiv</code>, <code>Europe/Warsaw</code>) або /cancel:',
    adm_wiz_tz_invalid: 'Некоректний часовий пояс. Спробуйте <code>Europe/Kyiv</code> або <code>UTC</code>.',

    // Admin: Special Cleanings
    adm_sp_title: '✨ <b>Спецприбирання</b>\nЗаплануйте одноразове прибирання на наступний цикл або регулярне кожні N циклів.',
    adm_sp_empty: 'Немає запланованих спецприбирань.',
    adm_sp_add: '➕ Додати спецприбирання',
    adm_sp_standalone: 'Окремий слот',
    adm_sp_attached: 'Додано до: {name}',
    adm_sp_oneoff: 'Тільки наступний цикл',
    adm_sp_repeat: 'Кожні {n} цикл(и/ів) (через {due})',
    adm_sp_auto: 'Авто-призначення',
    adm_sp_pinned: 'Закріплено: {name}',
    adm_wiz_sp_title: 'Надішліть назву спецприбирання (напр. <code>Помити холодильник</code>) або /cancel:',
    adm_wiz_sp_target: 'Це має бути окремий слот чи додатковий пункт до наявної зони?',
    adm_wiz_sp_repeat: 'Повторюваність для <b>{title}</b>:',
    adm_wiz_sp_repeat_custom: 'Кожні N циклів (вказати)',
    adm_wiz_sp_repeat_num: 'Надішліть інтервал у циклах (напр. <code>4</code>) або /cancel:',
    adm_wiz_sp_assign: 'Хто виконуватиме <b>{title}</b>?',

    // Admin: Purchases & Joint Fund
    adm_pur_title:
      '🛒 <b>Покупки та спільна каса</b>\n\n' +
      'Скарбник спільної каси: <b>{treasurer}</b>\n' +
      'Валюта: <b>{currency}</b>\n' +
      'Мешканцям дозволено /buy: <b>{allowBuy}</b>\n' +
      'Регулярні правила: <b>{rules}</b>\n' +
      'Очікують покупки: <b>{pending}</b>\n' +
      'Очікують компенсації: <b>{unpaid}</b>',
    adm_pur_add: '➕ Додати покупку / правило',
    adm_pur_list: '📋 Поточні та неоплачені',
    adm_pur_rules: '🔁 Регулярні правила',
    adm_pur_treasurer: '💰 Скарбник каси',
    adm_pur_currency: '💱 Валюта',
    adm_pur_toggle_buy: '🙋 Дозвіл /buy',
    adm_pur_treasurer_title: '💰 Оберіть скарбника спільної каси (отримувач запитів за замовчуванням):',
    adm_pur_treasurer_none: 'Немає (будь-який адмін)',
    adm_pur_currency_title: '💱 Оберіть валюту або введіть власну:',
    adm_pur_currency_custom: '✏️ Власна',
    adm_wiz_currency: 'Надішліть код валюти (напр. <code>UAH</code>, <code>EUR</code>, <code>USD</code>) або /cancel:',
    adm_wiz_pur_item: 'Надішліть назву товару (напр. <code>Засіб для посуду та губки</code>) або /cancel:',
    adm_wiz_pur_timing: 'Коли запланувати покупку <b>{item}</b>?',
    adm_pur_t_now: 'Зараз (одноразово)',
    adm_pur_t_days: 'Регулярно (кожні N днів)',
    adm_wiz_pur_interval_days: 'Повторювати кожні скільки днів? Введіть число (1–365) або /cancel:',
    adm_wiz_pur_assign: 'Як призначити <b>{item}</b>?',
    adm_pur_added_now: '✅ Покупку створено та опубліковано у групі!',
    adm_pur_added_rule: '✅ Регулярне правило покупки створено!',
    adm_pur_rules_title: '🔁 <b>Регулярні правила покупок</b>\nНатисніть, щоб видалити правило:',
    adm_pur_rules_empty: 'Регулярних правил покупок поки немає.',
    adm_pur_pending_title: '📋 <b>Очікувані покупки та компенсації</b>',
    adm_pur_pending_empty: 'Немає очікуваних покупок чи неоплачених компенсацій! ✨',

    // Admin: Check-off & Stats
    adm_ver_title:
      '✅ <b>Відмітки та статистика</b>\n\n' +
      'Мешканці самі відмічають свої секції як виконані (режим довіри). Адміни також можуть відмітити будь-яке завдання вручну, якщо хтось забув натиснути кнопку, або повернути на доопрацювання.',
    adm_ver_checkoff_now: '👑 Відмітити поточний цикл',
    adm_ver_stats: '📊 Статистика',
  },
};

export function t(lang, key, params = {}) {
  const dict = STRINGS[lang] || STRINGS.en;
  let text = dict[key] ?? STRINGS.en[key] ?? key;
  for (const [k, v] of Object.entries(params)) {
    text = text.replaceAll(`{${k}}`, String(v ?? ''));
  }
  return text;
}

export function dayName(lang, dow) {
  const d = ((Number(dow) || 0) % 7 + 7) % 7;
  return t(lang, `dow_${d}`);
}

export function cadenceLabel(group) {
  const lang = group.lang || 'en';
  if (group.cadenceType === 'weekly') return t(lang, 'cadence_weekly');
  if (group.cadenceType === 'biweekly') return t(lang, 'cadence_biweekly');
  if (group.cadenceType === 'every_n_days') {
    return t(lang, 'cadence_every_n_days', { days: group.cadenceDays });
  }
  return t(lang, 'cadence_manual');
}
