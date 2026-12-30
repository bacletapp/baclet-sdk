import type { PendingDatabaseWrite } from "../cache/index.js";
type Row = Record<string, unknown>;
/** The table and row that a waiting write is for. */
export declare function targetOf(write: PendingDatabaseWrite): {
    table: string;
    key: string;
};
export declare function changeRow(row: Row | null, writes: PendingDatabaseWrite[], userID: string | null): Row | null;
/** Shows waiting writes in a list as the server would: filtered, in order, and within the limit. */
export declare function changeRows(rows: Row[], writes: PendingDatabaseWrite[], params: Record<string, string>, userID: string | null): Row[];
export {};
