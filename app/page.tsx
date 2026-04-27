// "use client";

// // ═══════════════════════════════════════════════════════════════
// // HOME PAGE — Auto-redirect to schedule or show setup instructions
// // ═══════════════════════════════════════════════════════════════

// import { useEffect, useState } from "react";
// import { Loader2 } from "lucide-react";

// interface ScheduleInfo {
//   id: string;
//   project_id: string;
//   name: string;
//   url: string;
// }

// interface HealthResponse {
//   status: string;
//   db: string;
//   tables: string[];
//   schedules: ScheduleInfo[];
// }

// export default function Home() {
//   const [health, setHealth] = useState<HealthResponse | null>(null);
//   const [error, setError] = useState<string | null>(null);
//   const [loading, setLoading] = useState(true);

//   useEffect(() => {
//     fetch("/api/v1/health")
//       .then((res) => {
//         if (!res.ok) throw new Error(`Health check failed: ${res.status}`);
//         return res.json();
//       })
//       .then((data: HealthResponse) => {
//         setHealth(data);
//         // Auto-redirect to the first schedule if one exists
//         if (data.schedules?.length > 0) {
//           window.location.href = data.schedules[0].url;
//           return;
//         }
//         setLoading(false);
//       })
//       .catch((err) => {
//         setError(err.message);
//         setLoading(false);
//       });
//   }, []);

//   if (loading) {
//     return (
//       <div className="flex flex-1 flex-col items-center justify-center bg-[#1E1E22] text-white gap-3">
//         <Loader2 className="h-6 w-6 animate-spin text-teal-400" />
//         <div className="text-sm text-zinc-400">Connecting to database...</div>
//       </div>
//     );
//   }

//   if (error) {
//     return (
//       <div className="flex flex-1 flex-col items-center justify-center bg-[#1E1E22] text-white gap-4 px-8">
//         <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-500/20">
//           <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
//             <path d="M12 8v4m0 4h.01M12 2a10 10 0 100 20 10 10 0 000-20z" stroke="#ef4444" strokeWidth="2" strokeLinecap="round"/>
//           </svg>
//         </div>
//         <div className="text-center">
//           <h2 className="text-lg font-semibold text-red-400">Database Connection Error</h2>
//           <p className="mt-2 max-w-md text-sm text-zinc-500">{error}</p>
//           <p className="mt-4 text-sm text-zinc-600">
//             Check your <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-teal-300">.env</code> file
//             and make sure <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-teal-300">DATABASE_URL</code> is correct.
//           </p>
//         </div>
//       </div>
//     );
//   }

//   // No schedules exist — show seed instructions
//   return (
//     <div className="flex flex-1 flex-col items-center justify-center bg-[#1E1E22] text-white gap-6 px-8">
//       <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-teal-500/20">
//         <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
//           <rect x="3" y="5" width="18" height="3" rx="1" fill="#2DBDB6"/>
//           <rect x="3" y="10" width="12" height="3" rx="1" fill="#2DBDB6" opacity="0.7"/>
//           <rect x="3" y="15" width="14" height="3" rx="1" fill="#2DBDB6" opacity="0.5"/>
//         </svg>
//       </div>
//       <div className="text-center">
//         <h1 className="text-2xl font-bold">Structum Scheduling</h1>
//         <p className="mt-2 text-sm text-zinc-400">
//           No schedules found. Run the seed to get started.
//         </p>
//       </div>

//       <div className="mt-2 w-full max-w-md rounded-lg border border-zinc-700 bg-zinc-800/50 p-4">
//         <div className="text-xs font-medium uppercase tracking-wider text-teal-400">
//           Quick Setup
//         </div>
//         <div className="mt-3 space-y-2">
//           <div className="flex items-start gap-2">
//             <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-teal-500/20 text-[10px] font-bold text-teal-400">1</span>
//             <div className="text-sm text-zinc-300">
//               Open a terminal in the project root
//             </div>
//           </div>
//           <div className="flex items-start gap-2">
//             <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-teal-500/20 text-[10px] font-bold text-teal-400">2</span>
//             <div>
//               <div className="text-sm text-zinc-300">Run the seed script:</div>
//               <code className="mt-1 block rounded bg-zinc-900 px-3 py-2 text-xs text-teal-300 font-mono">
//                 npx tsx db/seed-50-tasks.ts
//               </code>
//             </div>
//           </div>
//           <div className="flex items-start gap-2">
//             <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-teal-500/20 text-[10px] font-bold text-teal-400">3</span>
//             <div className="text-sm text-zinc-300">
//               The seed will print a URL — click it or refresh this page
//             </div>
//           </div>
//         </div>
//       </div>

//       {health && (
//         <div className="mt-2 text-xs text-zinc-600">
//           DB: {health.db} · Tables: {health.tables.join(", ")}
//         </div>
//       )}
//     </div>
//   );
// }
// app/page.tsx
// ─────────────────────────────────────────────────────────────
// Root redirect — no client JS, no fetch, no loading state.
// Sends the browser straight to the default project's schedule
// list on both localhost and production.
// ─────────────────────────────────────────────────────────────

import { redirect } from "next/navigation";
import { DEFAULT_PROJECT_ID } from "@/hooks";

export default function RootPage() {
  redirect(`/schedule/${DEFAULT_PROJECT_ID}`);
}