import type { StudyPlanTask } from "@/lib/types";

export function localDate(value: Date) {
  return [value.getFullYear(), String(value.getMonth() + 1).padStart(2, "0"), String(value.getDate()).padStart(2, "0")].join("-");
}
export function parseDay(value: string) {
  return new Date(value + "T12:00:00");
}
export function addDays(value: string, amount: number) {
  const day = parseDay(value);
  day.setDate(day.getDate() + amount);
  return localDate(day);
}
export function weekDates(value: string) {
  const day = parseDay(value);
  const monday = addDays(value, -((day.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}
export function monthDates(value: string) {
  const day = parseDay(value);
  day.setDate(1);
  const start = weekDates(localDate(day))[0];
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}
export function shiftMonth(value: string, amount: number) {
  const day = parseDay(value);
  const wanted = day.getDate();
  day.setDate(1);
  day.setMonth(day.getMonth() + amount);
  const max = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate();
  day.setDate(Math.min(wanted, max));
  return localDate(day);
}

export const clockLabel = (minute: number) => String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
export const clockMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));

export function dailyTimeline(tasks: StudyPlanTask[], date: string, preferred = "09:00") {
  let cursor = clockMinutes(preferred);
  return tasks.filter((task) => task.scheduled_date === date).sort((a, b) =>
    (a.start_minute ?? 1440) - (b.start_minute ?? 1440) || a.position - b.position,
  ).map((task) => {
    const start = task.start_minute ?? cursor;
    const gap = Math.max(0, start - cursor);
    const previousEnd = cursor;
    cursor = Math.max(cursor, start + task.target_minutes);
    return { task, start, gap, previousEnd };
  });
}
