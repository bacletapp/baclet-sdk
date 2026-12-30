/** The table and row that a waiting write is for. */
export function targetOf(write) {
    const body = write.body;
    return { table: body?.path ?? "", key: body?.key ?? decodeURIComponent(write.path.split("/").pop() ?? "") };
}
const isTime = (value) => typeof value === "string" && /^\d{4}-\d\d-\d\d[T ]\d\d:/.test(value);
/** Below zero when a comes first. Missing values come last, as in PostgreSQL. */
function compare(a, b) {
    const missingA = a === null || a === undefined;
    const missingB = b === null || b === undefined;
    if (missingA || missingB)
        return Number(missingA) - Number(missingB);
    if (isTime(a) && isTime(b))
        return Date.parse(a) - Date.parse(b);
    if (typeof a === "number" || typeof b === "number")
        return Number(a) - Number(b);
    const [left, right] = [String(a), String(b)];
    return left < right ? -1 : left > right ? 1 : 0;
}
function matches(row, params) {
    const conditions = params.where ? JSON.parse(params.where) : [];
    if (params.orderBy && params.equalTo !== undefined)
        conditions.push([params.orderBy, "==", params.equalTo]);
    return conditions.every(([field, op, wanted]) => {
        const value = row[field];
        if (op === "in")
            return Array.isArray(wanted) && wanted.some((one) => compare(value, one) === 0);
        const missing = value === null || value === undefined;
        if (op === "==")
            return wanted === null ? missing : !missing && compare(value, wanted) === 0;
        if (op === "!=")
            return wanted === null ? !missing : missing || compare(value, wanted) !== 0;
        if (missing)
            return false;
        const order = compare(value, wanted);
        return op === ">" ? order > 0 : op === ">=" ? order >= 0 : op === "<" ? order < 0 : order <= 0;
    });
}
/** The row after a write, or null when there is none. */
function change(row, write, userID, orderBy) {
    if (write.method === "DELETE")
        return null;
    const { key } = targetOf(write);
    const body = write.body;
    // update() changes a row that is there. push() and set() may create it.
    if (!row && !body.key)
        return null;
    const time = new Date(write.createdAt).toISOString();
    const given = {};
    for (const [field, value] of Object.entries(body.value ?? {})) {
        const special = typeof value === "object" && value !== null && value[".sv"] === "timestamp";
        given[field] = special ? time : value;
    }
    if (row)
        return { ...row, ...given, key };
    // The server fills these in. Until then the new row still needs its place in the list.
    const filled = userID ? { ownerId: userID } : {};
    if (orderBy === "createdAt" || orderBy === "updatedAt")
        filled[orderBy] = time;
    return { ...filled, ...given, key };
}
export function changeRow(row, writes, userID) {
    return writes.reduce((current, write) => change(current, write, userID), row);
}
/** Shows waiting writes in a list as the server would: filtered, in order, and within the limit. */
export function changeRows(rows, writes, params, userID) {
    let next = rows;
    for (const write of writes) {
        const { key } = targetOf(write);
        const at = next.findIndex((row) => String(row.key) === key);
        const row = change(at < 0 ? null : next[at], write, userID, params.orderBy);
        const before = next;
        next = next.filter((_, index) => index !== at);
        if (!row || !matches(row, params))
            continue;
        const direction = params.desc ? -1 : 1;
        if (!params.orderBy) {
            next.splice(at < 0 ? next.length : at, 0, row);
        }
        else if (at >= 0 && compare(before[at][params.orderBy], row[params.orderBy]) === 0) {
            next.splice(at, 0, row);
        }
        else {
            const value = row[params.orderBy];
            if (params.cursor !== undefined && compare(value, params.cursor) * direction <= 0)
                continue;
            // Of two rows made at the same moment, the later one counts as newer.
            const place = next.findIndex((other) => {
                const order = compare(other[params.orderBy], value) * direction;
                return order > 0 || (order === 0 && direction < 0);
            });
            next.splice(place < 0 ? next.length : place, 0, row);
        }
    }
    return params.limit ? next.slice(0, Number(params.limit)) : next;
}
