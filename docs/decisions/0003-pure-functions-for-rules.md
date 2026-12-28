# 0003 - Business rules as pure functions

**Status:** accepted · **Authors:** the team

## Context
The requirement asks for the late penalty to be calculated on the server by a pure function covered by unit
tests. The same care helps the other rules (due date, ISBN check digit, pagination, input validation).

## Decision
The rules that need no files live in small modules that read nothing and use no hidden clock:
`loanRules.js` (due date, extension, days overdue, penalty), `isbn.js`, `pagination.js` and
`bookValidation.js`. The current time is always passed in as an argument. The services (`loanService.js`,
`reservationService.js`, ...) read the files, call the pure functions and write the result.

## Alternatives considered
- **Rules inside the route handlers** - fewer files, but every test needs the HTTP layer and the data files.
- **Calculating the penalty when the list is read** - nothing to store, but the amount would change if the
  rule changed; here it is saved when the book is returned, so a paid penalty never changes.

## Consequences
- (+) A case such as "100 days late" or "returned exactly on the due moment" is one line in a unit test, with no waiting.
- (-) A little more code: a service calls the pure function and also does the file work.
- Each started day of delay counts as a full day; this is a choice, documented in `loanRules.js`.
