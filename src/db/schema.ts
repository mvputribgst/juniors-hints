import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const syncTokens = pgTable(
  'sync_tokens',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    label: text('label').notNull(),
    tokenPrefix: text('token_prefix').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [index('sync_tokens_user_id_idx').on(table.userId)]
);

export const learningLogs = pgTable(
  'learning_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    clientLogId: text('client_log_id').notNull(),
    deviceId: text('device_id').notNull(),
    deviceLabel: text('device_label'),
    extensionVersion: text('extension_version').notNull(),
    uploaderVersion: text('uploader_version').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow().notNull(),
    vote: text('vote').notNull(),
    captureMode: text('capture_mode').notNull(),
    popupCollapsed: boolean('popup_collapsed').notNull().default(false),
    passiveOutcome: text('passive_outcome'),
    learnedToDictionary: boolean('learned_to_dictionary').notNull().default(false),
    attemptNumber: integer('attempt_number').notNull().default(1),
    gaveUp: boolean('gave_up').notNull().default(false),
    challengeType: text('challenge_type').notNull(),
    directionMode: text('direction_mode').notNull(),
    resolvedDirection: text('resolved_direction').notNull(),
    promptText: text('prompt_text').notNull(),
    suggestedAnswer: text('suggested_answer').notNull(),
    duolingoOfficialAnswer: text('duolingo_official_answer'),
    userSubmittedAnswer: text('user_submitted_answer'),
    userCorrectAnswer: text('user_correct_answer'),
    duolingoVerdict: text('duolingo_verdict'),
    source: text('source').notNull(),
    aiStatus: text('ai_status'),
    confidenceLevel: text('confidence_level'),
    failureCategory: text('failure_category'),
    choiceIndex: integer('choice_index'),
    blankTemplate: text('blank_template'),
    rejectedAnswersJson: text('rejected_answers_json'),
    choicesJson: text('choices_json'),
    wordBankJson: text('word_bank_json'),
    storyContextJson: text('story_context_json'),
    rawCandidatesJson: text('raw_candidates_json'),
    domSummary: text('dom_summary'),
  },
  (table) => [
    uniqueIndex('learning_logs_user_client_log_uidx').on(table.userId, table.clientLogId),
    index('learning_logs_user_recorded_idx').on(table.userId, table.recordedAt),
    index('learning_logs_version_idx').on(table.extensionVersion),
    index('learning_logs_device_idx').on(table.deviceId),
    index('learning_logs_outcome_idx').on(table.passiveOutcome),
  ]
);

export const autoLearnEntries = pgTable(
  'auto_learn_entries',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    pairKey: text('pair_key').notNull(),
    en: text('en').notNull(),
    it: text('it').notNull(),
    note: text('note'),
    extensionVersion: text('extension_version').notNull(),
    deviceId: text('device_id').notNull(),
    deviceLabel: text('device_label'),
    seenCount: integer('seen_count').notNull().default(1),
    learnedAt: timestamp('learned_at', { withTimezone: true }).notNull(),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('auto_learn_user_pair_uidx').on(table.userId, table.pairKey),
    index('auto_learn_user_uploaded_idx').on(table.userId, table.uploadedAt),
    index('auto_learn_version_idx').on(table.extensionVersion),
  ]
);

export const usersRelations = relations(users, ({ many }) => ({
  syncTokens: many(syncTokens),
  learningLogs: many(learningLogs),
  autoLearnEntries: many(autoLearnEntries),
}));

export const syncTokensRelations = relations(syncTokens, ({ one }) => ({
  owner: one(users, {
    fields: [syncTokens.userId],
    references: [users.id],
  }),
}));

export const learningLogsRelations = relations(learningLogs, ({ one }) => ({
  owner: one(users, {
    fields: [learningLogs.userId],
    references: [users.id],
  }),
}));

export const autoLearnEntriesRelations = relations(autoLearnEntries, ({ one }) => ({
  owner: one(users, {
    fields: [autoLearnEntries.userId],
    references: [users.id],
  }),
}));
