# Documentation checklist (Lab 9, step 8)

| Requirement | Where | How it was verified | Done |
|---|---|---|---|
| architecture diagram | `DOCUMENTATION.md` section 2 | every box is a folder or file of the repository | [x] |
| the diagrams are drawn on GitHub | sections 2 and 3 | open the file on GitHub and check the three diagrams | [ ] |
| data model | section 3 | the fields match the objects in the JSON files and the services | [x] |
| endpoints: method, path, body, status codes | section 4 | all 21 routes found with the search of step 6 have a row; the status codes were obtained with `curl` on a running server (step 7) and are covered by tests | [x] |
| installation steps | section 6 | the commands were run on a clean copy (`npm ci`, tests, server start, `create-user`) | [x] |
| the "colleague test" | section 6 | another person installs the project only from the documentation | [ ] |
| environment variables | section 7 + `backend/.env.example` | every variable read by the code is in both places | [x] |
| testing and deployment | sections 8 and 9 | the test command runs; the public address answers `/api/health` | [ ] (public address pending) |
| design decisions | section 10 + `docs/decisions/` | each decision has alternatives and consequences | [x] |
| README | `README.md` | purpose, quick start, tests, link to the documentation; public links and team still to fill in | [ ] |

To list the routes from the code (step 6):

```bash
grep -rnE "^\s*(app|[a-zA-Z]*[rR]outer)\.(get|post|put|patch|delete)\(" backend \
  --include=*.js --exclude-dir=node_modules --exclude-dir=__tests__
```
