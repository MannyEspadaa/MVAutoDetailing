// Phase 1 tables only. Later phases add their own tables (plan, exit rule 5).
import {
  pgTable,
  pgEnum,
  text,
  timestamp,
  uuid,
  integer,
  jsonb,
  boolean,
  index,
  primaryKey,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const roleEnum = pgEnum("role", ["customer", "staff", "admin"]);

// Requirements doc, "Core data entities": User = id, name, email, phone,
// password hash, role (customer, staff, admin), created date.
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name"),
  email: text("email").notNull().unique(), // stored lower-cased
  phone: text("phone"),
  // Phase 3 profile (FR-C2): default address for mobile bookings and notification preferences.
  defaultAddress: text("default_address"),
  notifyEmail: boolean("notify_email").notNull().default(true),
  notifySms: boolean("notify_sms").notNull().default(false),
  passwordHash: text("password_hash"),
  role: roleEnum("role").notNull().default("customer"),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  // Phase 8 (D-09): areas the admin has granted this staff member: reports, catalog, bookings, allJobs.
  permissions: text("permissions").array().notNull().default(sql`'{}'::text[]`),
});

// Server-side sessions. The cookie holds a random token; only its SHA-256 is stored.
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(), // sha256(token)
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(), // absolute
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const tokenKindEnum = pgEnum("token_kind", ["verify_email", "reset_password", "set_password", "change_email"]);

export const authTokens = pgTable("auth_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  kind: tokenKindEnum("kind").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  // change_email: the new address, applied only when the link is used.
  payload: text("payload"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

// Fixed-window counters with an optional lockout (NFR-5, decision D-10).
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull(),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
});

// Business settings (FR-A16). Key/value so later phases add keys without migrations.
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

// FR-A15 audit log. Created in P1 as part of the foundation; nothing writes to it until P5.
export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  actorUserId: uuid("actor_user_id"),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entity_id"),
  details: jsonb("details"),
  at: timestamp("at", { withTimezone: true }).notNull(),
});

export const channelEnum = pgEnum("channel", ["email", "sms"]);
export const outboxStatusEnum = pgEnum("outbox_status", ["pending", "sent", "failed"]);

// Every outgoing message. In development the outbox *is* the mailbox.
export const outbox = pgTable(
  "outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id"),
    channel: channelEnum("channel").notNull(),
    toAddress: text("to_address").notNull(),
    template: text("template").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    status: outboxStatusEnum("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    error: text("error"),
  },
  (t) => [index("outbox_to_idx").on(t.toAddress)],
);

export const jobStatusEnum = pgEnum("job_status", ["pending", "running", "done", "failed"]);

// Timed work (reminders, hold expiry, review requests) driven by the injectable clock.
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(),
    runAt: timestamp("run_at", { withTimezone: true }).notNull(),
    payload: jsonb("payload").notNull(),
    status: jobStatusEnum("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    cancelled: boolean("cancelled").notNull().default(false),
  },
  (t) => [index("jobs_due_idx").on(t.status, t.runAt)],
);

// ---------------------------------------------------------------------------
// Phase 2: service catalog, media, gallery (FR-A5, FR-A12, FR-H2–H4, FR-H7).

export const vehicleSizeEnum = pgEnum("vehicle_size", ["sedan", "suv", "truck", "van"]);

// Uploaded files. Bytes live on disk (MEDIA_DIR); this row is the index.
export const media = pgTable("media", {
  id: uuid("id").primaryKey().defaultRandom(),
  fileName: text("file_name").notNull(), // <id>.<ext> inside MEDIA_DIR
  mime: text("mime").notNull(),
  bytes: integer("bytes").notNull(),
  width: integer("width"),
  height: integer("height"),
  originalName: text("original_name"),
  // Private files (vehicle photos, later job photos) are never served by /media; their own
  // routes check access (review P2 F-8).
  isPublic: boolean("is_public").notNull().default(true),
  uploadedBy: uuid("uploaded_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

// Requirements doc entity "Service": id, name, description, inclusions, duration, active flag, photos.
export const services = pgTable("services", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  inclusions: jsonb("inclusions").$type<string[]>().notNull().default([]),
  durationMin: integer("duration_min").notNull(),
  active: boolean("active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

// Entity "ServicePrice": service, vehicle size class, price. Money is stored in cents.
export const servicePrices = pgTable(
  "service_prices",
  {
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    size: vehicleSizeEnum("size").notNull(),
    priceCents: integer("price_cents").notNull(),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.size] })],
);

export const servicePhotos = pgTable("service_photos", {
  id: uuid("id").primaryKey().defaultRandom(),
  serviceId: uuid("service_id")
    .notNull()
    .references(() => services.id, { onDelete: "cascade" }),
  mediaId: uuid("media_id")
    .notNull()
    .references(() => media.id),
  alt: text("alt").notNull(),
  sort: integer("sort").notNull().default(0),
});

// Entity "AddOn": id, name, price, extra duration.
export const addOns = pgTable("add_ons", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  priceCents: integer("price_cents").notNull(),
  extraMin: integer("extra_min").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

// Which add-ons a service offers (UC-13 step 3 "attaches available add-ons").
export const serviceAddOns = pgTable(
  "service_add_ons",
  {
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    addOnId: uuid("add_on_id")
      .notNull()
      .references(() => addOns.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.addOnId] })],
);

// Before/after pairs for the homepage gallery (FR-H4, FR-A12).
export const galleryPairs = pgTable("gallery_pairs", {
  id: uuid("id").primaryKey().defaultRandom(),
  beforeMediaId: uuid("before_media_id")
    .notNull()
    .references(() => media.id),
  afterMediaId: uuid("after_media_id")
    .notNull()
    .references(() => media.id),
  caption: text("caption").notNull().default(""),
  beforeAlt: text("before_alt").notNull(),
  afterAlt: text("after_alt").notNull(),
  sort: integer("sort").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

// ---------------------------------------------------------------------------
// Phase 3: garage, staff schedules (FR-C3, FR-A6).

// Entity "Vehicle": owner, make, model, year, color, size class, plate, photo.
export const vehicles = pgTable("vehicles", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  make: text("make").notNull(),
  model: text("model").notNull(),
  year: integer("year").notNull(),
  color: text("color").notNull(),
  size: vehicleSizeEnum("size").notNull(),
  plate: text("plate").notNull(),
  photoMediaId: uuid("photo_media_id").references(() => media.id, { onDelete: "set null" }),
  // D-15: a vehicle with booking history is hidden from the garage and wizard, not deleted.
  hiddenAt: timestamp("hidden_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

// Entity "StaffSchedule": staff, weekday, start, end, days off.
export const staffHours = pgTable(
  "staff_hours",
  {
    staffId: uuid("staff_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    weekday: text("weekday").notNull(), // mon..sun
    start: text("start").notNull(), // HH:MM
    end: text("end").notNull(),
  },
  (t) => [primaryKey({ columns: [t.staffId, t.weekday] })],
);

export const staffDaysOff = pgTable(
  "staff_days_off",
  {
    staffId: uuid("staff_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(), // YYYY-MM-DD, business local date
    note: text("note").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.staffId, t.date] })],
);

// ---------------------------------------------------------------------------
// Phase 4: booking with deposit (UC-07, FR-C4, FR-C5, NFR-6, NFR-8).

export const bookingStatusEnum = pgEnum("booking_status", ["booked", "confirmed", "in_progress", "ready", "completed", "cancelled"]);
export const locationEnum = pgEnum("location_type", ["shop", "mobile"]);

/** Price snapshot stored on holds and bookings (FR-A5c: later price changes don't alter it). */
export type PriceSnapshot = {
  lines: { label: string; cents: number }[];
  subtotalCents: number;
  taxRateBps: number;
  taxCents: number;
  totalCents: number;
  depositCents: number;
  balanceCents: number;
};

/** One row per business-local date that has ever had a hold; locked to serialise slot decisions. */
export const bookingDays = pgTable("booking_days", {
  date: text("date").primaryKey(),
});

// UC-07 step 6: a slot held for 10 minutes while the customer pays.
export const holds = pgTable(
  "holds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerKey: text("owner_key").notNull(), // "user:<id>" or "guest:<sha256 of the guest cookie>"
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    serviceName: text("service_name").notNull(),
    addOnIds: jsonb("add_on_ids").$type<string[]>().notNull().default([]),
    size: vehicleSizeEnum("size").notNull(),
    vehicleId: uuid("vehicle_id").references(() => vehicles.id, { onDelete: "set null" }),
    vehicleLabel: text("vehicle_label").notNull(),
    date: text("date").notNull(),
    startMin: integer("start_min").notNull(),
    durationMin: integer("duration_min").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    location: locationEnum("location").notNull(),
    address: text("address"),
    notes: text("notes").notNull().default(""),
    price: jsonb("price").$type<PriceSnapshot>().notNull(),
    guestName: text("guest_name"),
    guestEmail: text("guest_email"),
    guestPhone: text("guest_phone"),
    saveCard: boolean("save_card").notNull().default(false),
    provider: text("provider"),
    providerSession: text("provider_session"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("holds_date_idx").on(t.date)],
);

// Entity "Booking".
export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ref: text("ref").notNull().unique(),
    customerId: uuid("customer_id").references(() => users.id, { onDelete: "set null" }),
    guestName: text("guest_name"),
    guestEmail: text("guest_email"),
    guestPhone: text("guest_phone"),
    guestOwnerKey: text("guest_owner_key"), // lets the guest's browser open the confirmation
    serviceId: uuid("service_id").references(() => services.id, { onDelete: "set null" }),
    serviceName: text("service_name").notNull(),
    addOnIds: jsonb("add_on_ids").$type<string[]>().notNull().default([]),
    size: vehicleSizeEnum("size").notNull(),
    vehicleId: uuid("vehicle_id").references(() => vehicles.id, { onDelete: "set null" }),
    vehicleLabel: text("vehicle_label").notNull(),
    date: text("date").notNull(),
    startMin: integer("start_min").notNull(),
    durationMin: integer("duration_min").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    location: locationEnum("location").notNull(),
    address: text("address"),
    notes: text("notes").notNull().default(""),
    status: bookingStatusEnum("status").notNull().default("booked"),
    price: jsonb("price").$type<PriceSnapshot>().notNull(),
    totalCents: integer("total_cents").notNull(),
    depositCents: integer("deposit_cents").notNull(),
    providerSession: text("provider_session").unique(),
    reminderJobId: uuid("reminder_job_id"),
    // Phase 5 (UC-14, UC-16): assignment, internal note, cancellation, and who created it.
    assignedStaffId: uuid("assigned_staff_id").references(() => users.id, { onDelete: "set null" }),
    internalNote: text("internal_note").notNull().default(""), // admin and assigned staff only
    source: text("source").notNull().default("online"), // online | admin (phone or walk-in)
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"), // customer_request | no_show | business
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("bookings_date_idx").on(t.date), index("bookings_customer_idx").on(t.customerId), index("bookings_staff_idx").on(t.assignedStaffId)],
);

// FR-A8: admin notes on a customer record.
export const customerNotes = pgTable("customer_notes", {
  id: uuid("id").primaryKey().defaultRandom(),
  customerId: uuid("customer_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

// Entity "Payment". Only provider references, brand and last four digits (NFR-6, FR-C10c).
export const payments = pgTable("payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  bookingId: uuid("booking_id")
    .notNull()
    .references(() => bookings.id, { onDelete: "cascade" }),
  // deposit | balance | refund | fee. A "fee" row is part of the deposit kept under the
  // cancellation rule (UC-08 3a); no money moves for it.
  kind: text("kind").notNull(),
  amountCents: integer("amount_cents").notNull(),
  provider: text("provider").notNull(), // fake | stripe | manual (cash or in-person card, P6)
  providerRef: text("provider_ref").notNull(),
  cardBrand: text("card_brand"),
  cardLast4: text("card_last4"),
  // Phase 6 (FR-A9, UC-18): how it was paid, who recorded it, and what a refund or fee applies to.
  method: text("method").notNull().default("card"), // card | cash | in_person_card
  recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
  refundOf: uuid("refund_of"),
  note: text("note").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

// D-24: cards saved with the provider; the system keeps the provider's references only.
export const savedCards = pgTable("saved_cards", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  customerRef: text("customer_ref").notNull(),
  paymentMethodRef: text("payment_method_ref").notNull(),
  brand: text("brand").notNull(),
  last4: text("last4").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

// The stand-in provider's own record of money moved (its "test dashboard", TC-029 s5, TC-030 s3).
export const fakeProviderEvents = pgTable("fake_provider_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").notNull(), // charge | refund
  amountCents: integer("amount_cents").notNull(),
  ref: text("ref").notNull(), // pi_test_… for a charge, re_test_… for a refund
  paymentRef: text("payment_ref"), // for a refund: the charge it refunds
  cardBrand: text("card_brand"),
  cardLast4: text("card_last4"),
  description: text("description").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

// Local stand-in for the payment provider (dev and tests). It plays the provider's role: the card
// form is its page, and it keeps only a token, brand and last four, as a real provider exposes.
export const fakeProviderSessions = pgTable("fake_provider_sessions", {
  id: text("id").primaryKey(),
  amountCents: integer("amount_cents").notNull(),
  description: text("description").notNull(),
  status: text("status").notNull(), // open | authorized | captured | voided
  returnUrl: text("return_url").notNull(),
  allowSaveCard: boolean("allow_save_card").notNull().default(false),
  saveCard: boolean("save_card").notNull().default(false),
  cardToken: text("card_token"),
  cardBrand: text("card_brand"),
  cardLast4: text("card_last4"),
  declines: integer("declines").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  capturedAt: timestamp("captured_at", { withTimezone: true }),
});

// ---------------------------------------------------------------------------
// Phase 7: job board, live progress, service history, reviews, templates, notifications.

// Entity "JobUpdate": booking, staff, status, note, photos, timestamp. One row per status change
// or note. Notes are for the team; the customer sees status changes and photos (A-66).
export const jobUpdates = pgTable(
  "job_updates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").references(() => users.id, { onDelete: "set null" }),
    status: text("status"), // the status moved to, when this is a status change
    note: text("note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("job_updates_booking_idx").on(t.bookingId)],
);

// Before and after photos for a job. Files are private (media.isPublic false); the photo route
// serves them to the booking's customer, the assigned staff member and admins.
export const jobPhotos = pgTable(
  "job_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    mediaId: uuid("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // before | after
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("job_photos_booking_idx").on(t.bookingId)],
);

// The service checklist (FR-A7): one row per item ticked on a job.
export const jobChecklist = pgTable(
  "job_checklist",
  {
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    item: text("item").notNull(),
    doneBy: uuid("done_by").references(() => users.id, { onDelete: "set null" }),
    doneAt: timestamp("done_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.bookingId, t.item] })],
);

// UC-17 3a: extra work found during a job, sent to the customer to approve (declined: D-08).
export const extraWork = pgTable(
  "extra_work",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    addOnId: uuid("add_on_id").references(() => addOns.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    priceCents: integer("price_cents").notNull(),
    status: text("status").notNull().default("pending"), // pending | approved | declined
    requestedBy: uuid("requested_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [index("extra_work_booking_idx").on(t.bookingId)],
);

// Entity "Review": booking, customer, rating 1 to 5, text, approved flag, admin reply.
// One per booking (FR-C11), enforced by the unique index as well as the service.
export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").references(() => users.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull(), // shown on the homepage: first name and initial
    rating: integer("rating").notNull(),
    text: text("text").notNull().default(""),
    status: text("status").notNull().default("pending"), // pending | approved | hidden
    reply: text("reply").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    moderatedAt: timestamp("moderated_at", { withTimezone: true }),
    moderatedBy: uuid("moderated_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [uniqueIndex("reviews_booking_uq").on(t.bookingId), check("reviews_rating_ck", sql`${t.rating} between 1 and 5`)],
);

// FR-A14: the four editable message templates. A missing row means the built-in default.
export const messageTemplates = pgTable("message_templates", {
  key: text("key").primaryKey(), // confirmation | reminder | ready | review_request
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
});

// Entity "Notification": user, channel, template, sent time, status. Every message to a customer
// account is listed here (FR-C15), including those not emailed because email is off (PT-03b).
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    channel: text("channel").notNull().default("email"),
    template: text("template").notNull(),
    kind: text("kind").notNull(), // confirmation | reminder | promotion | update
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    status: text("status").notNull(), // sent | not_emailed | email_failed (P10)
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt)],
);

// Entity "Promotion": code, discount type, amount, expiry, usage limit, times used (FR-A13a).
// Redemption is not built (D-17), so times used stays 0 until it is.
export const promotions = pgTable("promotions", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(), // stored upper-case
  kind: text("kind").notNull(), // percent | amount
  value: integer("value").notNull(), // whole percent, or cents
  expiresOn: text("expires_on"), // YYYY-MM-DD, last day the code works; null = no expiry
  usageLimit: integer("usage_limit"), // null = no limit
  timesUsed: integer("times_used").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
});

// UC-03 / D-14: contact-form enquiries, listed for the admin and emailed to the business.
export const enquiries = pgTable(
  "enquiries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull().default(""),
    message: text("message").notNull(),
    status: text("status").notNull().default("new"), // new | handled
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    handledBy: uuid("handled_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("enquiries_created_idx").on(t.createdAt)],
);
