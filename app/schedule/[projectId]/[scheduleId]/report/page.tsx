import { ScheduleReportView } from "@/components/scheduling/report/ScheduleReportView";

interface ReportPageProps {
  params: Promise<{ projectId: string; scheduleId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function ScheduleReportPage({
  params,
  searchParams,
}: ReportPageProps) {
  const { projectId, scheduleId } = await params;
  const resolvedSearchParams = await searchParams;

  return (
    <ScheduleReportView
      projectId={projectId}
      scheduleId={scheduleId}
      searchParams={resolvedSearchParams}
    />
  );
}
