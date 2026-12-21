"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.escapeRegex = escapeRegex;
exports.parsePagination = parsePagination;
exports.buildPaginationMeta = buildPaginationMeta;
function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function parsePagination(query, defaultLimit = 20, maxLimit = 100) {
    const rawPage = parseInt(String(query?.page ?? '1'), 10);
    const rawLimit = parseInt(String(query?.limit ?? String(defaultLimit)), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit = Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(rawLimit, maxLimit)
        : defaultLimit;
    return {
        page,
        limit,
        skip: (page - 1) * limit,
    };
}
function buildPaginationMeta(total, page, limit) {
    const totalPages = Math.max(1, Math.ceil(total / limit));
    return {
        total,
        page,
        limit,
        totalPages,
        hasMore: page < totalPages,
    };
}
