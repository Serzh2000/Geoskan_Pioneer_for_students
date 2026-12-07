export type AnalyticsUser = {
    id: string; login: string; fullName: string; role: 'admin' | 'teacher' | 'student'; orgId: string; orgName: string;
};

type FailureCounts = { failed: number; stalled: number; launchErrors: number; referenceFailed: number };
export type AnalyticsProblem = FailureCounts & {
    user: AnalyticsUser; track: string; questId: string; lastAt: number; solvedLater: boolean;
    /** Ошибки программ этого ученика на этой миссии: категория (запись словаря объяснений) либо обезличенный шаблон сообщения. */
    scriptErrors: Frequency[];
};
export type SlowStart = { sid: string; user: AnalyticsUser | null; track: string; at: number; ms: number };
type Frequency = { label: string; count: number };
/** Распределение времени: замеров, медиана и 95-й процентиль в миллисекундах. */
type Spread = { count: number; medianMs: number | null; p95Ms: number | null };
export type AdminAnalytics = {
    days: number;
    visitDays: number;
    matchCount: number;
    matches: AnalyticsUser[];
    attempts: FailureCounts & { total: number; solved: number; partial: number };
    /** errorKinds — вид и категория ошибки (`runtime.webgl`); loadMs — время от начала навигации до готовной страницы. */
    visits: { guests: number; users: number; activeSeconds: number; errors: number; browsers: Frequency[]; sources: Frequency[]; errorKinds: Frequency[]; loadMs: Spread | null };
    /**
     * Ошибки программ Lua/Python по категориям: journal — журнал посещений за 7 дней (гости и пользователи), checkLog —
     * истории проверок учеников за период. unexplained — ошибки без записи в словаре: обезличенные шаблоны сообщений.
     */
    scriptErrors: { journal: Frequency[]; checkLog: Frequency[]; unexplained: { label: string; journal: number; checkLog: number }[] };
    python: Spread & { slowCount: number; slowThresholdMs: number };
    /** Визиты без распознанного браузера и системы: скорее всего роботы, исполняющие скрипты. В общем числе визитов они учтены. */
    crawlers: number;
    problemCount: number;
    problems: AnalyticsProblem[];
    slowStarts: SlowStart[];
};
