import type { ScoItem } from "../projects/welearn/sco/parser";

type UnitLesson = Pick<ScoItem, "id" | "unit" | "link">;

export function nextUnitEntry(lessons: readonly UnitLesson[], currentId: string): UnitLesson | null {
    const index = lessons.findIndex(({ id }) => id === currentId);
    const current = lessons[index];
    const unit = current && /^Unit\s+(\d+)\b/i.exec(current.unit);
    if (!unit) throw new Error("目录里未确认当前单元。");

    const remaining = lessons.slice(index + 1);
    if (remaining.some((lesson) => lesson.unit === current.unit)) {
        throw new Error("目录显示本单元还有课件，已停在当前节。");
    }
    const nextNumber = Number(unit[1]) + 1;
    const first = remaining.find(({ unit: title }) =>
        Number(/^Unit\s+(\d+)\b/i.exec(title)?.[1]) === nextNumber);
    if (!first) return null;
    if (first.link.closest('.course_disable,.disabled,[disabled],[aria-disabled="true"],[data-disabled="1"]')) {
        throw new Error(first.unit + " 的第一节当前不可用。");
    }
    return first;
}
