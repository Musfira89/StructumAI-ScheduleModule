// ═══════════════════════════════════════════════════════════════
// BUILT-IN TEMPLATES — shipped with every new installation.
//
// These are read-only reference templates that demonstrate best-
// practice schedules for common construction project types.
// Users can see them, apply them, but cannot edit or delete them.
// ═══════════════════════════════════════════════════════════════

import type {
  ScheduleTemplate,
  TemplateBlueprintTask,
  TemplateBlueprintDependency,
} from "@/types";

// ── helpers ───────────────────────────────────────────────────
const CREATED = "2025-01-01T00:00:00.000Z";
const SYSTEM_TENANT = "__builtin__";

type BpTask = Pick<
  TemplateBlueprintTask,
  "outline_level" | "name" | "duration_minutes"
> &
  Partial<
    Pick<
      TemplateBlueprintTask,
      | "is_milestone"
      | "constraint_type"
      | "notes"
      | "area"
      | "trade"
      | "zone"
      | "building"
      | "level_floor"
      | "work_package"
      | "responsible_company"
      | "is_long_lead"
      | "is_permit_inspection"
    >
  > & {
  ref: string;
  parent?: string;
};
type BpDep = { pred: string; succ: string; type?: "FS" | "SS" | "FF" | "SF"; lag?: number };

function build(
  id: string,
  name: string,
  description: string,
  category: string,
  rawTasks: BpTask[],
  rawDeps: BpDep[]
): ScheduleTemplate {
  const tasks: TemplateBlueprintTask[] = rawTasks.map((t, i) => ({
    ref_id: t.ref,
    parent_ref_id: t.parent ?? null,
    outline_level: t.outline_level,
    sort_order: i + 1,
    name: t.name,
    duration_minutes: t.duration_minutes,
    is_milestone: t.is_milestone ?? false,
    constraint_type: "ASAP",
    notes: null,
    area: null,
    trade: null,
    zone: null,
    building: null,
    level_floor: null,
    work_package: null,
    responsible_company: null,
    is_long_lead: false,
    is_permit_inspection: false,
  }));

  const deps: TemplateBlueprintDependency[] = rawDeps.map((d) => ({
    predecessor_ref_id: d.pred,
    successor_ref_id: d.succ,
    link_type: d.type ?? "FS",
    lag_value: d.lag ?? 0,
    lag_unit: "d",
  }));

  return {
    id,
    tenant_id: SYSTEM_TENANT,
    name,
    description,
    category,
    is_builtin: true,
    task_count: tasks.length,
    dependency_count: deps.length,
    tasks,
    dependencies: deps,
    calendar: null,
    created_at: CREATED,
    updated_at: CREATED,
  };
}

// d(days) → minutes (8h working day)
const d = (days: number) => days * 8 * 60;
// m(milstone)
const ms = { duration_minutes: 0, is_milestone: true as const };

// ── Template 1: Commercial Office Build ──────────────────────
// 22 tasks, 6 phases, realistic FS dependencies
const COMMERCIAL_OFFICE = build(
  "builtin-commercial-office-v1",
  "Commercial Office Build",
  "Full lifecycle for a mid-rise commercial office fit-out: from permits through handover. Covers structural, MEP, finishes and commissioning phases.",
  "Commercial",
  [
    // Phase 1 — Pre-Construction
    { ref: "p1",  outline_level: 0, name: "Pre-Construction",             duration_minutes: d(20) },
    { ref: "t1",  outline_level: 1, name: "Project Initiation",          duration_minutes: d(3),  parent: "p1" },
    { ref: "t2",  outline_level: 1, name: "Permit Applications",         duration_minutes: d(10), parent: "p1", is_permit_inspection: true },
    { ref: "t3",  outline_level: 1, name: "Design Sign-off",             duration_minutes: d(5),  parent: "p1" },
    { ref: "m1",  outline_level: 1, name: "Pre-Construction Complete",   ...ms,                   parent: "p1" },

    // Phase 2 — Site Preparation
    { ref: "p2",  outline_level: 0, name: "Site Preparation",            duration_minutes: d(10) },
    { ref: "t4",  outline_level: 1, name: "Site Hoarding & Access",      duration_minutes: d(3),  parent: "p2" },
    { ref: "t5",  outline_level: 1, name: "Demolition / Strip-out",      duration_minutes: d(7),  parent: "p2" },

    // Phase 3 — Structural
    { ref: "p3",  outline_level: 0, name: "Structural Works",            duration_minutes: d(30) },
    { ref: "t6",  outline_level: 1, name: "Concrete Slabs",              duration_minutes: d(10), parent: "p3" },
    { ref: "t7",  outline_level: 1, name: "Steel Frame & Columns",       duration_minutes: d(12), parent: "p3" },
    { ref: "t8",  outline_level: 1, name: "Structural Inspection",       duration_minutes: d(2),  parent: "p3", is_permit_inspection: true },
    { ref: "m2",  outline_level: 1, name: "Structure Complete",          ...ms,                   parent: "p3" },

    // Phase 4 — MEP
    { ref: "p4",  outline_level: 0, name: "MEP Rough-in",                duration_minutes: d(25) },
    { ref: "t9",  outline_level: 1, name: "Electrical Rough-in",         duration_minutes: d(10), parent: "p4" },
    { ref: "t10", outline_level: 1, name: "Plumbing Rough-in",           duration_minutes: d(8),  parent: "p4" },
    { ref: "t11", outline_level: 1, name: "HVAC Ductwork",               duration_minutes: d(12), parent: "p4" },
    { ref: "t12", outline_level: 1, name: "MEP Inspection & Sign-off",   duration_minutes: d(2),  parent: "p4", is_permit_inspection: true },

    // Phase 5 — Finishes
    { ref: "p5",  outline_level: 0, name: "Interior Finishes",           duration_minutes: d(30) },
    { ref: "t13", outline_level: 1, name: "Drywall & Partitions",        duration_minutes: d(10), parent: "p5" },
    { ref: "t14", outline_level: 1, name: "Painting & Wall Finishes",    duration_minutes: d(8),  parent: "p5" },
    { ref: "t15", outline_level: 1, name: "Flooring & Ceiling Tiles",    duration_minutes: d(10), parent: "p5" },
    { ref: "t16", outline_level: 1, name: "Joinery & Fixtures",          duration_minutes: d(7),  parent: "p5" },

    // Phase 6 — Commissioning & Handover
    { ref: "p6",  outline_level: 0, name: "Commissioning & Handover",   duration_minutes: d(15) },
    { ref: "t17", outline_level: 1, name: "Systems Commissioning",       duration_minutes: d(5),  parent: "p6" },
    { ref: "t18", outline_level: 1, name: "Snagging & Defect Remediation", duration_minutes: d(5), parent: "p6" },
    { ref: "t19", outline_level: 1, name: "Final Inspections",           duration_minutes: d(3),  parent: "p6", is_permit_inspection: true },
    { ref: "m3",  outline_level: 1, name: "Practical Completion",        ...ms,                   parent: "p6" },
  ],
  [
    { pred: "t1", succ: "t2" },
    { pred: "t2", succ: "t3" },
    { pred: "t3", succ: "m1" },
    { pred: "m1", succ: "t4" },
    { pred: "t4", succ: "t5" },
    { pred: "t5", succ: "t6" },
    { pred: "t6", succ: "t7" },
    { pred: "t7", succ: "t8" },
    { pred: "t8", succ: "m2" },
    { pred: "m2", succ: "t9" },
    { pred: "m2", succ: "t10" },
    { pred: "m2", succ: "t11" },
    { pred: "t9", succ: "t12" },
    { pred: "t10", succ: "t12" },
    { pred: "t11", succ: "t12" },
    { pred: "t12", succ: "t13" },
    { pred: "t13", succ: "t14" },
    { pred: "t14", succ: "t15" },
    { pred: "t15", succ: "t16" },
    { pred: "t16", succ: "t17" },
    { pred: "t17", succ: "t18" },
    { pred: "t18", succ: "t19" },
    { pred: "t19", succ: "m3" },
  ]
);

// ── Template 2: Residential Home Build ──────────────────────
const RESIDENTIAL_HOME = build(
  "builtin-residential-home-v1",
  "Residential Home Build",
  "Ground-up construction of a single-family residential home. Includes foundations, framing, roofing, MEP and finishing works.",
  "Residential",
  [
    { ref: "p1",  outline_level: 0, name: "Pre-Construction",          duration_minutes: d(10) },
    { ref: "t1",  outline_level: 1, name: "Council Approvals & Permits", duration_minutes: d(7), parent: "p1", is_permit_inspection: true },
    { ref: "t2",  outline_level: 1, name: "Site Survey & Set-out",     duration_minutes: d(2),  parent: "p1" },
    { ref: "m1",  outline_level: 1, name: "Permits Approved",          ...ms,                   parent: "p1" },

    { ref: "p2",  outline_level: 0, name: "Earthworks & Foundations",  duration_minutes: d(12) },
    { ref: "t3",  outline_level: 1, name: "Site Clearing & Excavation", duration_minutes: d(4), parent: "p2" },
    { ref: "t4",  outline_level: 1, name: "Footings & Slab Pour",      duration_minutes: d(5),  parent: "p2" },
    { ref: "t5",  outline_level: 1, name: "Slab Cure & Strip",         duration_minutes: d(3),  parent: "p2" },

    { ref: "p3",  outline_level: 0, name: "Framing & Roofing",         duration_minutes: d(15) },
    { ref: "t6",  outline_level: 1, name: "Wall Framing",              duration_minutes: d(6),  parent: "p3" },
    { ref: "t7",  outline_level: 1, name: "Roof Trusses & Sarking",    duration_minutes: d(5),  parent: "p3" },
    { ref: "t8",  outline_level: 1, name: "Roof Cladding & Gutters",   duration_minutes: d(4),  parent: "p3" },
    { ref: "m2",  outline_level: 1, name: "Lock-up Achieved",          ...ms,                   parent: "p3" },

    { ref: "p4",  outline_level: 0, name: "Services Rough-in",         duration_minutes: d(12) },
    { ref: "t9",  outline_level: 1, name: "Electrical First Fix",      duration_minutes: d(4),  parent: "p4" },
    { ref: "t10", outline_level: 1, name: "Plumbing First Fix",        duration_minutes: d(4),  parent: "p4" },
    { ref: "t11", outline_level: 1, name: "Insulation",                duration_minutes: d(2),  parent: "p4" },

    { ref: "p5",  outline_level: 0, name: "Internal Finishes",         duration_minutes: d(20) },
    { ref: "t12", outline_level: 1, name: "Plasterboard & Cornice",    duration_minutes: d(6),  parent: "p5" },
    { ref: "t13", outline_level: 1, name: "Cabinetry & Joinery",       duration_minutes: d(5),  parent: "p5", is_long_lead: true },
    { ref: "t14", outline_level: 1, name: "Painting — Internal",       duration_minutes: d(5),  parent: "p5" },
    { ref: "t15", outline_level: 1, name: "Floor Finishes & Tiling",   duration_minutes: d(5),  parent: "p5" },
    { ref: "t16", outline_level: 1, name: "Electrical & Plumbing Final", duration_minutes: d(3),parent: "p5" },
    { ref: "t17", outline_level: 1, name: "Landscaping & Driveway",    duration_minutes: d(4),  parent: "p5" },
    { ref: "m3",  outline_level: 1, name: "Practical Completion",      ...ms,                   parent: "p5" },
  ],
  [
    { pred: "t1", succ: "t2" },
    { pred: "t2", succ: "m1" },
    { pred: "m1", succ: "t3" },
    { pred: "t3", succ: "t4" },
    { pred: "t4", succ: "t5" },
    { pred: "t5", succ: "t6" },
    { pred: "t6", succ: "t7" },
    { pred: "t7", succ: "t8" },
    { pred: "t8", succ: "m2" },
    { pred: "m2", succ: "t9" },
    { pred: "m2", succ: "t10" },
    { pred: "t9", succ: "t11" },
    { pred: "t10", succ: "t11" },
    { pred: "t11", succ: "t12" },
    { pred: "t12", succ: "t13" },
    { pred: "t12", succ: "t14" },
    { pred: "t13", succ: "t15" },
    { pred: "t14", succ: "t15" },
    { pred: "t15", succ: "t16" },
    { pred: "t16", succ: "t17" },
    { pred: "t17", succ: "m3" },
  ]
);

// ── Template 3: Office Renovation ────────────────────────────
const OFFICE_RENOVATION = build(
  "builtin-office-renovation-v1",
  "Office Renovation",
  "Phased refurbishment of an occupied commercial office. Includes strip-out, new partitions, MEP upgrades and a staged handover so the business keeps running.",
  "Renovation",
  [
    { ref: "p1",  outline_level: 0, name: "Planning & Approvals",       duration_minutes: d(10) },
    { ref: "t1",  outline_level: 1, name: "Scope & Design Sign-off",    duration_minutes: d(5),  parent: "p1" },
    { ref: "t2",  outline_level: 1, name: "Council / DA Approval",      duration_minutes: d(5),  parent: "p1", is_permit_inspection: true },

    { ref: "p2",  outline_level: 0, name: "Phase 1 — Strip-out",        duration_minutes: d(8) },
    { ref: "t3",  outline_level: 1, name: "Hoarding & Temp. Partition", duration_minutes: d(2),  parent: "p2" },
    { ref: "t4",  outline_level: 1, name: "Demolition — Floor 1",       duration_minutes: d(4),  parent: "p2" },
    { ref: "t5",  outline_level: 1, name: "Asbestos Clearance",         duration_minutes: d(2),  parent: "p2", is_permit_inspection: true },

    { ref: "p3",  outline_level: 0, name: "Phase 2 — Structural & MEP", duration_minutes: d(20) },
    { ref: "t6",  outline_level: 1, name: "New Partitions & Framing",   duration_minutes: d(8),  parent: "p3" },
    { ref: "t7",  outline_level: 1, name: "Electrical Upgrade",         duration_minutes: d(7),  parent: "p3" },
    { ref: "t8",  outline_level: 1, name: "HVAC Upgrade",               duration_minutes: d(8),  parent: "p3" },
    { ref: "t9",  outline_level: 1, name: "Data & AV Cabling",          duration_minutes: d(5),  parent: "p3" },

    { ref: "p4",  outline_level: 0, name: "Phase 3 — Finishes",         duration_minutes: d(15) },
    { ref: "t10", outline_level: 1, name: "Plasterboard & Painting",    duration_minutes: d(6),  parent: "p4" },
    { ref: "t11", outline_level: 1, name: "Carpet & Hard Flooring",     duration_minutes: d(4),  parent: "p4" },
    { ref: "t12", outline_level: 1, name: "Joinery & Kitchenette",      duration_minutes: d(5),  parent: "p4" },
    { ref: "t13", outline_level: 1, name: "Furniture Install",          duration_minutes: d(3),  parent: "p4", is_long_lead: true },
    { ref: "m1",  outline_level: 1, name: "Handover — Floor 1",         ...ms,                   parent: "p4" },
  ],
  [
    { pred: "t1", succ: "t2" },
    { pred: "t2", succ: "t3" },
    { pred: "t3", succ: "t4" },
    { pred: "t4", succ: "t5" },
    { pred: "t5", succ: "t6" },
    { pred: "t6", succ: "t7", type: "SS" },
    { pred: "t6", succ: "t8", type: "SS" },
    { pred: "t7", succ: "t9" },
    { pred: "t8", succ: "t9", type: "SS" },
    { pred: "t9", succ: "t10" },
    { pred: "t10", succ: "t11" },
    { pred: "t11", succ: "t12" },
    { pred: "t12", succ: "t13" },
    { pred: "t13", succ: "m1" },
  ]
);

// ── Template 4: Infrastructure — Road Upgrade ─────────────────
const ROAD_UPGRADE = build(
  "builtin-road-upgrade-v1",
  "Road Upgrade",
  "Carriageway rehabilitation and widening: from survey through earthworks, drainage, pavement layers and line-marking. Suitable for local road or arterial upgrade projects.",
  "Infrastructure",
  [
    { ref: "p1",  outline_level: 0, name: "Investigation & Design",     duration_minutes: d(15) },
    { ref: "t1",  outline_level: 1, name: "Geotechnical Investigation", duration_minutes: d(5),  parent: "p1" },
    { ref: "t2",  outline_level: 1, name: "Survey & Alignment Design",  duration_minutes: d(7),  parent: "p1" },
    { ref: "t3",  outline_level: 1, name: "Regulatory Approvals",       duration_minutes: d(5),  parent: "p1", is_permit_inspection: true },

    { ref: "p2",  outline_level: 0, name: "Earthworks",                 duration_minutes: d(20) },
    { ref: "t4",  outline_level: 1, name: "Traffic Management Setup",   duration_minutes: d(2),  parent: "p2" },
    { ref: "t5",  outline_level: 1, name: "Clearing & Grubbing",        duration_minutes: d(4),  parent: "p2" },
    { ref: "t6",  outline_level: 1, name: "Cut & Fill Earthworks",      duration_minutes: d(10), parent: "p2" },
    { ref: "t7",  outline_level: 1, name: "Subgrade Stabilisation",     duration_minutes: d(5),  parent: "p2" },

    { ref: "p3",  outline_level: 0, name: "Drainage",                   duration_minutes: d(10) },
    { ref: "t8",  outline_level: 1, name: "Stormwater Pipes & Pits",    duration_minutes: d(7),  parent: "p3" },
    { ref: "t9",  outline_level: 1, name: "Kerb & Channel",             duration_minutes: d(5),  parent: "p3" },

    { ref: "p4",  outline_level: 0, name: "Pavement",                   duration_minutes: d(15) },
    { ref: "t10", outline_level: 1, name: "Sub-base (Crushed Rock)",    duration_minutes: d(5),  parent: "p4" },
    { ref: "t11", outline_level: 1, name: "Base Course Asphalt",        duration_minutes: d(5),  parent: "p4" },
    { ref: "t12", outline_level: 1, name: "Wearing Course Asphalt",     duration_minutes: d(3),  parent: "p4" },
    { ref: "t13", outline_level: 1, name: "Line Marking & Signage",     duration_minutes: d(2),  parent: "p4" },
    { ref: "m1",  outline_level: 1, name: "Road Open to Traffic",       ...ms,                   parent: "p4" },
  ],
  [
    { pred: "t1", succ: "t2" },
    { pred: "t2", succ: "t3" },
    { pred: "t3", succ: "t4" },
    { pred: "t4", succ: "t5" },
    { pred: "t5", succ: "t6" },
    { pred: "t6", succ: "t7" },
    { pred: "t7", succ: "t8" },
    { pred: "t7", succ: "t9", type: "SS" },
    { pred: "t8", succ: "t10" },
    { pred: "t9", succ: "t10", type: "FS" },
    { pred: "t10", succ: "t11" },
    { pred: "t11", succ: "t12" },
    { pred: "t12", succ: "t13" },
    { pred: "t13", succ: "m1" },
  ]
);

// ── Template 5: Industrial Warehouse Build ───────────────────
const INDUSTRIAL_WAREHOUSE = build(
  "builtin-industrial-warehouse-v1",
  "Industrial Warehouse Build",
  "Tilt-panel or steel portal-frame warehouse from footings to fit-out. Includes concrete hardstand, dock levellers and basic amenities.",
  "Industrial",
  [
    { ref: "p1",  outline_level: 0, name: "Pre-Construction",           duration_minutes: d(12) },
    { ref: "t1",  outline_level: 1, name: "Engineering & DA",           duration_minutes: d(8),  parent: "p1", is_permit_inspection: true },
    { ref: "t2",  outline_level: 1, name: "Procurement — Long Lead",    duration_minutes: d(10), parent: "p1", is_long_lead: true },
    { ref: "m1",  outline_level: 1, name: "Permits Received",           ...ms,                   parent: "p1" },

    { ref: "p2",  outline_level: 0, name: "Civil & Earthworks",         duration_minutes: d(15) },
    { ref: "t3",  outline_level: 1, name: "Site Preparation",           duration_minutes: d(5),  parent: "p2" },
    { ref: "t4",  outline_level: 1, name: "Piling / Footings",          duration_minutes: d(7),  parent: "p2" },
    { ref: "t5",  outline_level: 1, name: "Ground Slab — Hardstand",    duration_minutes: d(6),  parent: "p2" },

    { ref: "p3",  outline_level: 0, name: "Structure",                  duration_minutes: d(18) },
    { ref: "t6",  outline_level: 1, name: "Steel Portal Frame",         duration_minutes: d(8),  parent: "p3" },
    { ref: "t7",  outline_level: 1, name: "Roof & Wall Cladding",       duration_minutes: d(7),  parent: "p3" },
    { ref: "t8",  outline_level: 1, name: "Tilt Panels (if applicable)", duration_minutes: d(5), parent: "p3" },
    { ref: "m2",  outline_level: 1, name: "Structure Complete",         ...ms,                   parent: "p3" },

    { ref: "p4",  outline_level: 0, name: "Services & Fit-out",         duration_minutes: d(15) },
    { ref: "t9",  outline_level: 1, name: "Electrical & Lighting",      duration_minutes: d(6),  parent: "p4" },
    { ref: "t10", outline_level: 1, name: "Fire Protection System",     duration_minutes: d(5),  parent: "p4" },
    { ref: "t11", outline_level: 1, name: "Dock Levellers & OH Doors",  duration_minutes: d(4),  parent: "p4", is_long_lead: true },
    { ref: "t12", outline_level: 1, name: "Amenities Block",            duration_minutes: d(5),  parent: "p4" },
    { ref: "t13", outline_level: 1, name: "External Works & Fencing",   duration_minutes: d(4),  parent: "p4" },
    { ref: "m3",  outline_level: 1, name: "Handover",                   ...ms,                   parent: "p4" },
  ],
  [
    { pred: "t1", succ: "t2", type: "SS" },
    { pred: "t1", succ: "m1" },
    { pred: "m1", succ: "t3" },
    { pred: "t3", succ: "t4" },
    { pred: "t4", succ: "t5" },
    { pred: "t5", succ: "t6" },
    { pred: "t2", succ: "t6", type: "FS" }, // long-lead steel arrives
    { pred: "t6", succ: "t7" },
    { pred: "t6", succ: "t8", type: "SS" },
    { pred: "t7", succ: "m2" },
    { pred: "t8", succ: "m2" },
    { pred: "m2", succ: "t9" },
    { pred: "m2", succ: "t10", type: "SS" },
    { pred: "m2", succ: "t11", type: "SS" },
    { pred: "t9", succ: "t12" },
    { pred: "t10", succ: "t12", type: "SS" },
    { pred: "t11", succ: "t12", type: "SS" },
    { pred: "t12", succ: "t13", type: "SS" },
    { pred: "t13", succ: "m3" },
  ]
);

// ── Exports ───────────────────────────────────────────────────

export const BUILTIN_TEMPLATES: ScheduleTemplate[] = [
  COMMERCIAL_OFFICE,
  RESIDENTIAL_HOME,
  OFFICE_RENOVATION,
  ROAD_UPGRADE,
  INDUSTRIAL_WAREHOUSE,
];

export const BUILTIN_TEMPLATE_IDS = new Set(BUILTIN_TEMPLATES.map((t) => t.id));
