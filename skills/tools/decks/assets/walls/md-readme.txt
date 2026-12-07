## How it works

The index is built over document fields: title, body, tags. A query
intersects posting lists per term and scores with tf-idf normalised by
document length.

### Quick start

    make run
    curl -s localhost:8080/search?q=hello | jq

### Index layout

| File     | Contents             | Size    |
| -------- | -------------------- | ------- |
| terms    | term -> id           | ~1 MB   |
| postings | id -> bitmap         | ~4 MB   |
| doclen   | id -> document length| ~100 KB |

### Limitations

- in-memory index, cold start is a full rebuild from PostgreSQL
- no morphology: exact word forms only
- refreshed once a minute, not in real time

### Next

- [ ] incremental updates from the wal
- [ ] prefix fuzzy search
- [ ] tag filters without losing ranking
