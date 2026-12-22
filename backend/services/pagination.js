/**
 * Pagination of a list. Pure function.
 */

/**
 * Returns one page of a list, plus the pagination details.
 * Pure function.
 * @param {Array} items
 * @param {number} page 1-based page number
 * @param {number} limit items per page
 * @returns {{items: Array, pagination: {page: number, limit: number, total: number, pages: number}}}
 */
const paginate = (items, page, limit) => {
  const total = items.length;
  const start = (page - 1) * limit;
  return {
    items: items.slice(start, start + limit),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  };
};

module.exports = { paginate };
