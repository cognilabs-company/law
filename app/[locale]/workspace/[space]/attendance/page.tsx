import { notFound } from "next/navigation";
import AttendanceDesk from "@/components/attendanceDesk/AttendanceDesk";

export default async function Attendance({ params }: { params: Promise<{ space: string }> }) {
  const { space } = await params;
  if (space !== "web" && space !== "admin" && space !== "pro") notFound();
  return <AttendanceDesk space={space} key={space} />;
}
