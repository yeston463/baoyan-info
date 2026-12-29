import { redirect } from "next/navigation";

export default function CalendarPage() {
  redirect("/saved?view=calendar");
}
