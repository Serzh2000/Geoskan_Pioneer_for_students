export type AnalyticsUser = {
    id: string; login: string; fullName: string; role: 'admin' | 'teacher' | 'student'; orgId: string; orgName: string;
};

type FailureCounts = { failed: number; stalled: number; launchErrors: number; referenceFailed: number };
export type AnalyticsProblem = FailureCounts & {
    user: AnalyticsUser; track: string; questId: string; lastAt: number; solvedLater: boolean;
};
export type SlowStart = { sid: string; user: AnalyticsUser | null; track: string; at: number; ms: number };
type Frequency = { label: string; count: number };
export type AdminAnalytics = {
    days: number;
    visitDays: number;
    matchCount: number;
    matches: AnalyticsUser[];
    attempts: FailureCounts & { total: number; solved: number; partial: number };
    visits: { guests: number; users: number; activeSeconds: number; errors: number; browsers: Frequency[]; sources: Frequency[] };
    python: { count: number; medianMs: number | null; p95Ms: number | null; slowCount: number; slowThresholdMs: number };
    problemCount: number;
    problems: AnalyticsProblem[];
    slowStarts: SlowStart[];
};
