/**
 * The example answers of Conduit's docs/DASHBOARD_API.md, copied verbatim on 2026-12-08;
 * `dash_hours` copied verbatim on 2026-12-09. `dash_meta` gained `"addons": []` later (compared 2026-12-09).
 * The limits of uploads and jobs are from 2026-12-10. The addon examples are built below.
 * Copied, not imported: this repo has no path into the Conduit repo. The MCP stub serves them; the contract
 * test (npm run test:contract) compares a live Conduit's answers with their shape. Refresh by copying the blocks again.
 */

/** `dash_meta`, example arguments `{}`. */
export const DASH_META_EXAMPLE: Record<string, unknown> = {
 "configHash": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
 "serverTime": "2026-12-07T12:00:00.000Z",
 "localDate": "2026-12-07",
 "limits": {
  "maxGetIds": 20,
  "getBudgetBytes": 65536,
  "maxResponseBytes": 1048576,
  "maxUploadBytes": 262144,
  "maxAddonFileBytes": 67108864,
  "maxAddonInputBytes": 20971520
 },
 "kinds": [
  {
   "name": "builds",
   "part": "state",
   "schemaVersion": 1,
   "records": 4,
   "state": "ok",
   "schema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://ai-cortex-conduit.invalid/example/n8n/builds-v1",
    "title": "Example kind: builds (synthetic); links to cards",
    "type": "object",
    "additionalProperties": false,
    "required": [
     "schemaVersion",
     "id",
     "kind",
     "title",
     "status"
    ],
    "properties": {
     "schemaVersion": {
      "const": 1
     },
     "id": {
      "type": "string"
     },
     "kind": {
      "const": "builds"
     },
     "title": {
      "type": "string",
      "minLength": 1
     },
     "status": {
      "type": "string",
      "enum": [
       "planned",
       "in-progress",
       "done"
      ]
     },
     "started": {
      "type": "string",
      "format": "date"
     },
     "comment": {
      "type": [
       "string",
       "null"
      ]
     },
     "nodeTypes": {
      "type": "array",
      "items": {
       "type": "string"
      }
     },
     "workflowIds": {
      "type": "array",
      "items": {
       "type": "string"
      }
     },
     "cardId": {
      "type": "string",
      "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
     }
    }
   },
   "links": {
    "cardId": "cards"
   },
   "write": null
  },
  {
   "name": "cards",
   "part": "external",
   "schemaVersion": 1,
   "records": 2,
   "state": "ok",
   "schema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://ai-cortex-conduit.invalid/example/n8n/cards-v1",
    "title": "Example kind: cards (synthetic; text that comes from an outside source)",
    "type": "object",
    "additionalProperties": false,
    "required": [
     "schemaVersion",
     "id",
     "kind",
     "title"
    ],
    "properties": {
     "schemaVersion": {
      "const": 1
     },
     "id": {
      "type": "string"
     },
     "kind": {
      "const": "cards"
     },
     "title": {
      "type": "string",
      "minLength": 1
     },
     "summary": {
      "type": "string"
     },
     "labels": {
      "type": "array",
      "items": {
       "type": "string"
      }
     }
    }
   },
   "links": {},
   "write": null
  },
  {
   "name": "notes",
   "part": "state",
   "schemaVersion": 1,
   "records": 18,
   "state": "ok",
   "schema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://ai-cortex-conduit.invalid/example/n8n/notes-v1",
    "title": "Example kind: notes (synthetic)",
    "type": "object",
    "additionalProperties": false,
    "required": [
     "schemaVersion",
     "id",
     "kind",
     "nodeType",
     "text"
    ],
    "properties": {
     "schemaVersion": {
      "const": 1
     },
     "id": {
      "type": "string"
     },
     "kind": {
      "const": "notes"
     },
     "nodeType": {
      "type": "string",
      "minLength": 1
     },
     "text": {
      "type": "string",
      "minLength": 1
     },
     "date": {
      "type": "string",
      "format": "date"
     }
    }
   },
   "links": {},
   "write": null
  },
  {
   "name": "deadlines",
   "part": "state",
   "schemaVersion": 2,
   "records": 9,
   "state": "ok",
   "schema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://ai-cortex-conduit.invalid/example/n8n/deadlines-v2",
    "title": "Example kind: deadlines v2 (synthetic); written through the add, edit and close tools and by derivations; closed by effects",
    "type": "object",
    "additionalProperties": false,
    "required": [
     "schemaVersion",
     "id",
     "kind",
     "what",
     "due",
     "status"
    ],
    "properties": {
     "schemaVersion": {
      "const": 2
     },
     "id": {
      "type": "string"
     },
     "kind": {
      "const": "deadlines"
     },
     "what": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
     },
     "due": {
      "type": "string",
      "format": "date"
     },
     "status": {
      "type": "string",
      "enum": [
       "open",
       "done"
      ]
     },
     "post": {
      "type": "string",
      "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
     },
     "topic": {
      "type": "string",
      "enum": [
       "publish",
       "impressions-24h",
       "impressions-7d",
       "other"
      ]
     },
     "who": {
      "type": [
       "string",
       "null"
      ],
      "enum": [
       "owner",
       "together",
       null
      ]
     },
     "closedOn": {
      "type": "string",
      "format": "date"
     },
     "closeReason": {
      "type": "string",
      "maxLength": 200
     },
     "createdBy": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "client",
       "session",
       "at"
      ],
      "properties": {
       "client": {
        "type": "string"
       },
       "session": {
        "type": [
         "string",
         "null"
        ]
       },
       "at": {
        "type": "string",
        "format": "date-time"
       }
      }
     },
     "changedBy": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "client",
       "session",
       "at"
      ],
      "properties": {
       "client": {
        "type": "string"
       },
       "session": {
        "type": [
         "string",
         "null"
        ]
       },
       "at": {
        "type": "string",
        "format": "date-time"
       }
      }
     }
    }
   },
   "links": {
    "post": "posts"
   },
   "write": {
    "noun": "deadline",
    "tools": [
     "add",
     "edit",
     "close"
    ],
    "lifecycle": {
     "field": "status",
     "initial": "open",
     "closed": "done",
     "closedOnField": "closedOn",
     "reasonField": "closeReason"
    },
    "provenance": {
     "created": "createdBy",
     "changed": "changedBy"
    },
    "inputSchemas": {
     "add": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "data"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "data": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
         "what": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
         },
         "due": {
          "type": "string",
          "format": "date"
         },
         "post": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
         },
         "topic": {
          "type": "string",
          "enum": [
           "publish",
           "impressions-24h",
           "impressions-7d",
           "other"
          ]
         },
         "who": {
          "type": [
           "string",
           "null"
          ],
          "enum": [
           "owner",
           "together",
           null
          ]
         }
        },
        "required": [
         "what",
         "due"
        ]
       }
      }
     },
     "edit": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "id",
       "expectedHash",
       "changes"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "id": {
        "type": "string",
        "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
       },
       "expectedHash": {
        "type": "string",
        "pattern": "^[0-9a-f]{12}$"
       },
       "changes": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
         "what": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
         },
         "due": {
          "type": "string",
          "format": "date"
         },
         "post": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
         },
         "topic": {
          "type": "string",
          "enum": [
           "publish",
           "impressions-24h",
           "impressions-7d",
           "other"
          ]
         },
         "who": {
          "type": [
           "string",
           "null"
          ],
          "enum": [
           "owner",
           "together",
           null
          ]
         }
        }
       },
       "remove": {
        "type": "array",
        "minItems": 1,
        "uniqueItems": true,
        "items": {
         "enum": [
          "post",
          "topic",
          "who"
         ]
        }
       }
      }
     },
     "close": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "id",
       "expectedHash"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "id": {
        "type": "string",
        "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
       },
       "expectedHash": {
        "type": "string",
        "pattern": "^[0-9a-f]{12}$"
       },
       "reason": {
        "type": "string",
        "maxLength": 2000
       }
      }
     }
    }
   }
  },
  {
   "name": "decisions",
   "part": "state",
   "schemaVersion": 1,
   "records": 2,
   "state": "ok",
   "schema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://ai-cortex-conduit.invalid/example/n8n/decisions-v1",
    "title": "Example kind: decisions (synthetic); written through the add, edit and close tools; links to daily",
    "type": "object",
    "additionalProperties": false,
    "required": [
     "schemaVersion",
     "id",
     "kind",
     "date",
     "text",
     "status",
     "createdBy"
    ],
    "properties": {
     "schemaVersion": {
      "const": 1
     },
     "id": {
      "type": "string"
     },
     "kind": {
      "const": "decisions"
     },
     "date": {
      "type": "string",
      "format": "date"
     },
     "text": {
      "type": "string",
      "minLength": 1
     },
     "reason": {
      "type": "string"
     },
     "commit": {
      "type": "string"
     },
     "status": {
      "type": "string",
      "enum": [
       "active",
       "closed"
      ]
     },
     "closedOn": {
      "type": "string",
      "format": "date"
     },
     "closeReason": {
      "type": "string"
     },
     "source": {
      "type": "string",
      "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
     },
     "createdBy": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "client",
       "session",
       "at"
      ],
      "properties": {
       "client": {
        "type": "string"
       },
       "session": {
        "type": [
         "string",
         "null"
        ]
       },
       "at": {
        "type": "string",
        "format": "date-time"
       }
      }
     },
     "changedBy": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "client",
       "session",
       "at"
      ],
      "properties": {
       "client": {
        "type": "string"
       },
       "session": {
        "type": [
         "string",
         "null"
        ]
       },
       "at": {
        "type": "string",
        "format": "date-time"
       }
      }
     }
    }
   },
   "links": {
    "source": "daily"
   },
   "write": {
    "noun": "decision",
    "tools": [
     "add",
     "edit",
     "close"
    ],
    "lifecycle": {
     "field": "status",
     "initial": "active",
     "closed": "closed",
     "closedOnField": "closedOn",
     "reasonField": "closeReason"
    },
    "provenance": {
     "created": "createdBy",
     "changed": "changedBy"
    },
    "inputSchemas": {
     "add": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "data"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "data": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
         "date": {
          "type": "string",
          "format": "date"
         },
         "text": {
          "type": "string",
          "minLength": 1
         },
         "reason": {
          "type": "string"
         },
         "commit": {
          "type": "string"
         },
         "source": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
         }
        },
        "required": [
         "date",
         "text"
        ]
       }
      }
     },
     "edit": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "id",
       "expectedHash",
       "changes"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "id": {
        "type": "string",
        "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
       },
       "expectedHash": {
        "type": "string",
        "pattern": "^[0-9a-f]{12}$"
       },
       "changes": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
         "date": {
          "type": "string",
          "format": "date"
         },
         "text": {
          "type": "string",
          "minLength": 1
         },
         "reason": {
          "type": "string"
         },
         "commit": {
          "type": "string"
         },
         "source": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
         }
        }
       },
       "remove": {
        "type": "array",
        "minItems": 1,
        "uniqueItems": true,
        "items": {
         "enum": [
          "reason",
          "commit",
          "source"
         ]
        }
       }
      }
     },
     "close": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "id",
       "expectedHash"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "id": {
        "type": "string",
        "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
       },
       "expectedHash": {
        "type": "string",
        "pattern": "^[0-9a-f]{12}$"
       },
       "reason": {
        "type": "string",
        "maxLength": 2000
       }
      }
     }
    }
   }
  },
  {
   "name": "tasks",
   "part": "state",
   "schemaVersion": 1,
   "records": 4,
   "state": "ok",
   "schema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://ai-cortex-conduit.invalid/example/n8n/tasks-v1",
    "title": "Example kind: tasks (synthetic); written through the add, edit and close tools; links to builds and cards",
    "type": "object",
    "additionalProperties": false,
    "required": [
     "schemaVersion",
     "id",
     "kind",
     "title",
     "status",
     "createdBy"
    ],
    "properties": {
     "schemaVersion": {
      "const": 1
     },
     "id": {
      "type": "string"
     },
     "kind": {
      "const": "tasks"
     },
     "title": {
      "type": "string",
      "minLength": 1
     },
     "build": {
      "type": "string",
      "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
     },
     "card": {
      "type": "string",
      "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
     },
     "due": {
      "type": "string",
      "format": "date"
     },
     "status": {
      "type": "string",
      "enum": [
       "open",
       "done"
      ]
     },
     "doneOn": {
      "type": "string",
      "format": "date"
     },
     "createdBy": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "client",
       "session",
       "at"
      ],
      "properties": {
       "client": {
        "type": "string"
       },
       "session": {
        "type": [
         "string",
         "null"
        ]
       },
       "at": {
        "type": "string",
        "format": "date-time"
       }
      }
     },
     "changedBy": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "client",
       "session",
       "at"
      ],
      "properties": {
       "client": {
        "type": "string"
       },
       "session": {
        "type": [
         "string",
         "null"
        ]
       },
       "at": {
        "type": "string",
        "format": "date-time"
       }
      }
     }
    }
   },
   "links": {
    "build": "builds",
    "card": "cards"
   },
   "write": {
    "noun": "task",
    "tools": [
     "add",
     "edit",
     "close"
    ],
    "lifecycle": {
     "field": "status",
     "initial": "open",
     "closed": "done",
     "closedOnField": "doneOn"
    },
    "provenance": {
     "created": "createdBy",
     "changed": "changedBy"
    },
    "inputSchemas": {
     "add": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "data"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "data": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
         "title": {
          "type": "string",
          "minLength": 1
         },
         "build": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
         },
         "card": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
         },
         "due": {
          "type": "string",
          "format": "date"
         }
        },
        "required": [
         "title"
        ]
       }
      }
     },
     "edit": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "id",
       "expectedHash",
       "changes"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "id": {
        "type": "string",
        "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
       },
       "expectedHash": {
        "type": "string",
        "pattern": "^[0-9a-f]{12}$"
       },
       "changes": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
         "title": {
          "type": "string",
          "minLength": 1
         },
         "build": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
         },
         "card": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
         },
         "due": {
          "type": "string",
          "format": "date"
         }
        }
       },
       "remove": {
        "type": "array",
        "minItems": 1,
        "uniqueItems": true,
        "items": {
         "enum": [
          "build",
          "card",
          "due"
         ]
        }
       }
      }
     },
     "close": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "id",
       "expectedHash"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "id": {
        "type": "string",
        "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
       },
       "expectedHash": {
        "type": "string",
        "pattern": "^[0-9a-f]{12}$"
       }
      }
     }
    }
   }
  },
  {
   "name": "daily",
   "part": "state",
   "schemaVersion": 1,
   "records": 2,
   "state": "ok",
   "schema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://ai-cortex-conduit.invalid/example/n8n/daily-v1",
    "title": "Example kind: daily (synthetic); written through the add tool only",
    "type": "object",
    "additionalProperties": false,
    "required": [
     "schemaVersion",
     "id",
     "kind",
     "date",
     "hours",
     "note",
     "createdBy"
    ],
    "properties": {
     "schemaVersion": {
      "const": 1
     },
     "id": {
      "type": "string"
     },
     "kind": {
      "const": "daily"
     },
     "date": {
      "type": "string",
      "format": "date"
     },
     "hours": {
      "type": "number"
     },
     "note": {
      "type": "string"
     },
     "decision": {
      "type": "string"
     },
     "createdBy": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "client",
       "session",
       "at"
      ],
      "properties": {
       "client": {
        "type": "string"
       },
       "session": {
        "type": [
         "string",
         "null"
        ]
       },
       "at": {
        "type": "string",
        "format": "date-time"
       }
      }
     }
    }
   },
   "links": {},
   "write": {
    "noun": "daily",
    "tools": [
     "add"
    ],
    "lifecycle": null,
    "provenance": {
     "created": "createdBy"
    },
    "inputSchemas": {
     "add": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "data"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "data": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
         "date": {
          "type": "string",
          "format": "date"
         },
         "hours": {
          "type": "number"
         },
         "note": {
          "type": "string"
         },
         "decision": {
          "type": "string"
         }
        },
        "required": [
         "date",
         "hours",
         "note"
        ]
       }
      }
     }
    }
   }
  },
  {
   "name": "posts",
   "part": "state",
   "schemaVersion": 1,
   "records": 2,
   "state": "ok",
   "schema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://ai-cortex-conduit.invalid/example/n8n/posts-v1",
    "title": "Example kind: posts (synthetic); written through the add, edit and close tools; a post creates deadlines",
    "type": "object",
    "additionalProperties": false,
    "required": [
     "schemaVersion",
     "id",
     "kind",
     "title",
     "plannedOn",
     "status",
     "createdBy"
    ],
    "properties": {
     "schemaVersion": {
      "const": 1
     },
     "id": {
      "type": "string"
     },
     "kind": {
      "const": "posts"
     },
     "title": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
     },
     "build": {
      "type": "string",
      "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
     },
     "plannedOn": {
      "type": "string",
      "format": "date"
     },
     "status": {
      "type": "string",
      "enum": [
       "planned",
       "published"
      ]
     },
     "publishedOn": {
      "type": "string",
      "format": "date"
     },
     "closeReason": {
      "type": "string",
      "maxLength": 200
     },
     "createdBy": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "client",
       "session",
       "at"
      ],
      "properties": {
       "client": {
        "type": "string"
       },
       "session": {
        "type": [
         "string",
         "null"
        ]
       },
       "at": {
        "type": "string",
        "format": "date-time"
       }
      }
     },
     "changedBy": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "client",
       "session",
       "at"
      ],
      "properties": {
       "client": {
        "type": "string"
       },
       "session": {
        "type": [
         "string",
         "null"
        ]
       },
       "at": {
        "type": "string",
        "format": "date-time"
       }
      }
     }
    }
   },
   "links": {
    "build": "builds"
   },
   "write": {
    "noun": "post",
    "tools": [
     "add",
     "edit",
     "close"
    ],
    "lifecycle": {
     "field": "status",
     "initial": "planned",
     "closed": "published",
     "closedOnField": "publishedOn",
     "reasonField": "closeReason"
    },
    "provenance": {
     "created": "createdBy",
     "changed": "changedBy"
    },
    "inputSchemas": {
     "add": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "data"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "data": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
         "title": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
         },
         "build": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
         },
         "plannedOn": {
          "type": "string",
          "format": "date"
         }
        },
        "required": [
         "title",
         "plannedOn"
        ]
       }
      }
     },
     "edit": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "id",
       "expectedHash",
       "changes"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "id": {
        "type": "string",
        "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
       },
       "expectedHash": {
        "type": "string",
        "pattern": "^[0-9a-f]{12}$"
       },
       "changes": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
         "title": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
         },
         "build": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
         },
         "plannedOn": {
          "type": "string",
          "format": "date"
         }
        }
       },
       "remove": {
        "type": "array",
        "minItems": 1,
        "uniqueItems": true,
        "items": {
         "enum": [
          "build"
         ]
        }
       }
      }
     },
     "close": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "id",
       "expectedHash"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "id": {
        "type": "string",
        "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
       },
       "expectedHash": {
        "type": "string",
        "pattern": "^[0-9a-f]{12}$"
       },
       "reason": {
        "type": "string",
        "maxLength": 2000
       }
      }
     }
    }
   }
  },
  {
   "name": "metrics",
   "part": "state",
   "schemaVersion": 1,
   "records": 1,
   "state": "ok",
   "schema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://ai-cortex-conduit.invalid/example/n8n/metrics-v1",
    "title": "Example kind: metrics (synthetic); one reading of the impressions of a post; written with add only",
    "type": "object",
    "additionalProperties": false,
    "required": [
     "schemaVersion",
     "id",
     "kind",
     "post",
     "window",
     "impressions",
     "date",
     "createdBy"
    ],
    "properties": {
     "schemaVersion": {
      "const": 1
     },
     "id": {
      "type": "string"
     },
     "kind": {
      "const": "metrics"
     },
     "post": {
      "type": "string",
      "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
     },
     "window": {
      "type": "string",
      "enum": [
       "impressions-24h",
       "impressions-7d"
      ]
     },
     "impressions": {
      "type": "integer",
      "minimum": 0
     },
     "date": {
      "type": "string",
      "format": "date"
     },
     "createdBy": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "client",
       "session",
       "at"
      ],
      "properties": {
       "client": {
        "type": "string"
       },
       "session": {
        "type": [
         "string",
         "null"
        ]
       },
       "at": {
        "type": "string",
        "format": "date-time"
       }
      }
     }
    }
   },
   "links": {
    "post": "posts"
   },
   "write": {
    "noun": "metrics",
    "tools": [
     "add"
    ],
    "lifecycle": null,
    "provenance": {
     "created": "createdBy"
    },
    "inputSchemas": {
     "add": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "data"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "data": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
         "post": {
          "type": "string",
          "pattern": "^[a-z0-9][a-z0-9_-]{0,63}$"
         },
         "window": {
          "type": "string",
          "enum": [
           "impressions-24h",
           "impressions-7d"
          ]
         },
         "impressions": {
          "type": "integer",
          "minimum": 0
         },
         "date": {
          "type": "string",
          "format": "date"
         }
        },
        "required": [
         "post",
         "window",
         "impressions",
         "date"
        ]
       }
      }
     }
    }
   }
  },
  {
   "name": "handoffs",
   "part": "state",
   "schemaVersion": 1,
   "records": 5,
   "state": "ok",
   "schema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://ai-cortex-conduit.invalid/example/n8n/handoffs-v1",
    "title": "Example kind: handoffs (synthetic); what a session leaves for the next one; add only, never edited",
    "type": "object",
    "additionalProperties": false,
    "required": [
     "schemaVersion",
     "id",
     "kind",
     "date",
     "firstSteps",
     "createdBy"
    ],
    "properties": {
     "schemaVersion": {
      "const": 1
     },
     "id": {
      "type": "string"
     },
     "kind": {
      "const": "handoffs"
     },
     "date": {
      "type": "string",
      "format": "date"
     },
     "firstSteps": {
      "type": "array",
      "minItems": 1,
      "maxItems": 5,
      "items": {
       "type": "string",
       "minLength": 1,
       "maxLength": 200,
       "pattern": "^[^\\u0000-\\u001F\\u007F]+$"
      }
     },
     "open": {
      "type": "array",
      "maxItems": 5,
      "items": {
       "type": "string",
       "minLength": 1,
       "maxLength": 200,
       "pattern": "^[^\\u0000-\\u001F\\u007F]+$"
      }
     },
     "traps": {
      "type": "array",
      "maxItems": 5,
      "items": {
       "type": "string",
       "minLength": 1,
       "maxLength": 200,
       "pattern": "^[^\\u0000-\\u001F\\u007F]+$"
      }
     },
     "createdBy": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "client",
       "session",
       "at"
      ],
      "properties": {
       "client": {
        "type": "string"
       },
       "session": {
        "type": [
         "string",
         "null"
        ]
       },
       "at": {
        "type": "string",
        "format": "date-time"
       }
      }
     }
    }
   },
   "links": {},
   "write": {
    "noun": "handoff",
    "tools": [
     "add"
    ],
    "lifecycle": null,
    "provenance": {
     "created": "createdBy"
    },
    "inputSchemas": {
     "add": {
      "type": "object",
      "additionalProperties": false,
      "required": [
       "requestKey",
       "data"
      ],
      "properties": {
       "requestKey": {
        "type": "string",
        "pattern": "^[A-Za-z0-9._-]{8,64}$",
        "description": "A new unique key for every intended change, for example an action word plus 12 or more random characters; reuse it only to retry the same call."
       },
       "data": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
         "date": {
          "type": "string",
          "format": "date"
         },
         "firstSteps": {
          "type": "array",
          "minItems": 1,
          "maxItems": 5,
          "items": {
           "type": "string",
           "minLength": 1,
           "maxLength": 200,
           "pattern": "^[^\\u0000-\\u001F\\u007F]+$"
          }
         },
         "open": {
          "type": "array",
          "maxItems": 5,
          "items": {
           "type": "string",
           "minLength": 1,
           "maxLength": 200,
           "pattern": "^[^\\u0000-\\u001F\\u007F]+$"
          }
         },
         "traps": {
          "type": "array",
          "maxItems": 5,
          "items": {
           "type": "string",
           "minLength": 1,
           "maxLength": 200,
           "pattern": "^[^\\u0000-\\u001F\\u007F]+$"
          }
         }
        },
        "required": [
         "date",
         "firstSteps"
        ]
       }
      }
     }
    }
   }
  },
  {
   "name": "state",
   "part": "state",
   "schemaVersion": 1,
   "records": 1,
   "state": "ok",
   "schema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://ai-cortex-conduit.invalid/example/n8n/state-v1",
    "title": "Example kind: state (synthetic); one read-only record: where the work stands",
    "type": "object",
    "additionalProperties": false,
    "required": [
     "schemaVersion",
     "id",
     "kind",
     "phase",
     "focus",
     "openQuestion"
    ],
    "properties": {
     "schemaVersion": {
      "const": 1
     },
     "id": {
      "type": "string"
     },
     "kind": {
      "const": "state"
     },
     "phase": {
      "type": "string",
      "maxLength": 300
     },
     "focus": {
      "type": "string",
      "maxLength": 300
     },
     "openQuestion": {
      "type": "string",
      "maxLength": 300
     }
    }
   },
   "links": {},
   "write": null
  }
 ],
 "rules": [
  {
   "id": "no-links-in-body",
   "text": "Do not put links in the body of a post.",
   "personas": [
    "*"
   ],
   "expires": null
  },
  {
   "id": "name-nodes",
   "text": "Give every n8n node a descriptive name.",
   "personas": [
    "n8n-builder"
   ],
   "expires": null
  },
  {
   "id": "short-answers",
   "text": "Keep status answers to three lines.",
   "personas": [
    "doc-writer"
   ],
   "expires": null
  },
  {
   "id": "handoff-at-end",
   "text": "At the end of a session call add_handoff with first steps in order, open items and traps; do not copy state, deadlines or tasks.",
   "personas": [
    "*"
   ],
   "expires": null
  },
  {
   "id": "handover-is-a-task",
   "text": "An open handover to another repo or session is a task (add_task), not only a handoff line.",
   "personas": [
    "*"
   ],
   "expires": null
  },
  {
   "id": "old-rule",
   "text": "A rule that expired in January 2026.",
   "personas": [
    "*"
   ],
   "expires": "2026-01-31"
  }
 ],
 "personas": [
  {
   "name": "n8n-builder",
   "description": "Builds and documents n8n workflows.",
   "sources": [
    {
     "id": "rules",
     "module": "rules",
     "required": true
    },
    {
     "id": "open-deadlines",
     "module": "kind",
     "kind": "deadlines",
     "required": true,
     "fields": [
      "due",
      "what"
     ]
    },
    {
     "id": "build",
     "module": "kind",
     "kind": "builds",
     "required": false,
     "fields": [
      "title",
      "status",
      "nodeTypes",
      "cardId"
     ]
    },
    {
     "id": "card",
     "module": "kind",
     "kind": "cards",
     "required": false,
     "fields": [
      "summary"
     ]
    },
    {
     "id": "open-tasks",
     "module": "kind",
     "kind": "tasks",
     "required": false,
     "fields": [
      "title",
      "due",
      "build",
      "card"
     ]
    },
    {
     "id": "node-notes",
     "module": "kind",
     "kind": "notes",
     "required": false,
     "fields": [
      "nodeType",
      "text"
     ]
    },
    {
     "id": "build-ids",
     "module": "kind",
     "kind": "builds",
     "required": false,
     "fields": [
      "workflowIds"
     ]
    }
   ]
  },
  {
   "name": "doc-writer",
   "description": "Writes documentation from finished builds.",
   "sources": [
    {
     "id": "rules",
     "module": "rules",
     "required": true
    },
    {
     "id": "done-builds",
     "module": "kind",
     "kind": "builds",
     "required": false,
     "fields": [
      "title",
      "started"
     ]
    }
   ]
  },
  {
   "name": "start",
   "description": "Session start: rules, state, due deadlines, latest handoffs, open tasks.",
   "sources": [
    {
     "id": "rules",
     "module": "rules",
     "required": true
    },
    {
     "id": "state",
     "module": "kind",
     "kind": "state",
     "required": true,
     "fields": [
      "phase",
      "focus",
      "openQuestion"
     ]
    },
    {
     "id": "due-deadlines",
     "module": "kind",
     "kind": "deadlines",
     "required": true,
     "fields": [
      "due",
      "what",
      "who"
     ]
    },
    {
     "id": "last-handoffs",
     "module": "kind",
     "kind": "handoffs",
     "required": true,
     "fields": [
      "date",
      "firstSteps",
      "open",
      "traps"
     ]
    },
    {
     "id": "open-tasks",
     "module": "kind",
     "kind": "tasks",
     "required": false,
     "fields": [
      "title",
      "build",
      "due"
     ]
    }
   ]
  }
 ],
 "workspaces": [
  {
   "name": "build-work",
   "category": "project",
   "clients": [
    "claude-code",
    "codex"
   ],
   "personas": [
    "n8n-builder",
    "start"
   ],
   "startPersona": "start"
  },
  {
   "name": "docs-work",
   "category": "side",
   "clients": [
    "claude-code"
   ],
   "personas": [
    "doc-writer"
   ]
  }
 ],
 "addons": [],
 "dashboard": {
  "maxResponseBytes": 1048576,
  "kinds": [
   {
    "kind": "deadlines",
    "columns": [
     "due",
     "what",
     "status",
     "who"
    ],
    "order": [
     {
      "field": "due",
      "dir": "asc"
     }
    ]
   }
  ],
  "menu": [
   {
    "id": "daily-log",
    "label": "Daily log",
    "type": "view",
    "kind": "daily",
    "order": [
     {
      "field": "date",
      "dir": "desc"
     }
    ],
    "columns": [
     "date",
     "hours",
     "note"
    ],
    "every": "daily",
    "doneWhen": {
     "field": "date"
    }
   },
   {
    "id": "new-task",
    "label": "Add a task",
    "type": "form",
    "tool": "add_task"
   }
  ]
 }
};

export const DASH_META_EXAMPLE_ARGS = {} as const;

/** `dash_records`, example arguments `{"kind":"deadlines","where":[{"field":"status","op":"eq","value":{"const":"open"}}],"order":[{"field":"due","dir":"asc"}],"limit":2}`. */
export const DASH_RECORDS_EXAMPLE: Record<string, unknown> = {
  "part": "state",
  "total": 6,
  "items": [
    {
      "record": {
        "due": "2026-12-05",
        "id": "d0005",
        "kind": "deadlines",
        "schemaVersion": 2,
        "status": "open",
        "what": "Answer the spreadsheet quota question"
      },
      "hash": "1fe8b2fc0040"
    },
    {
      "record": {
        "due": "2026-12-09",
        "id": "d0001",
        "kind": "deadlines",
        "schemaVersion": 2,
        "status": "open",
        "what": "Review the webhook build"
      },
      "hash": "27ef0d840325"
    }
  ],
  "truncated": false
};

export const DASH_RECORDS_EXAMPLE_ARGS = {"kind":"deadlines","where":[{"field":"status","op":"eq","value":{"const":"open"}}],"order":[{"field":"due","dir":"asc"}],"limit":2} as const;

/** `dash_calls`, example arguments `{"date":"2026-12-07","order":"asc","limit":4}`. */
export const DASH_CALLS_EXAMPLE: Record<string, unknown> = {
  "items": [
    {
      "t": "2026-12-07T12:00:00.000Z",
      "callId": "5bc0258aef54",
      "client": "claude-code-hook",
      "session": "sess-example",
      "persona": null,
      "category": null,
      "operation": "session_start",
      "outcome": "ok",
      "durationMs": 4,
      "records": []
    },
    {
      "t": "2026-12-07T12:00:00.000Z",
      "callId": "80e54aaf1479",
      "client": "claude-code",
      "session": "sess-example",
      "persona": "start",
      "category": null,
      "operation": "context",
      "outcome": "ok",
      "durationMs": 4,
      "records": [
        [
          "state",
          "s0001",
          "238c0ed50090"
        ],
        [
          "deadlines",
          "d0005",
          "1fe8b2fc0040"
        ],
        [
          "handoffs",
          "h0005",
          "cb25a249ff0b"
        ],
        [
          "handoffs",
          "h0004",
          "a81bd9b3afcb"
        ],
        [
          "handoffs",
          "h0003",
          "088ec9b57cf5"
        ],
        [
          "tasks",
          "t0001",
          "9bc2a66ca649"
        ],
        [
          "tasks",
          "t0003",
          "9a04dc0d541e"
        ]
      ]
    },
    {
      "t": "2026-12-07T12:00:00.000Z",
      "callId": "a50a6fd4399e",
      "client": "claude-code",
      "session": "sess-example",
      "persona": null,
      "category": null,
      "operation": "add_task",
      "outcome": "ok",
      "durationMs": 4,
      "records": [
        [
          "tasks",
          "t0004",
          "661519a38964"
        ]
      ],
      "effects": []
    }
  ],
  "total": 3,
  "skipped": 0,
  "truncated": false
};

export const DASH_CALLS_EXAMPLE_ARGS = {"date":"2026-12-07","order":"asc","limit":4} as const;

/** `dash_contexts`, example arguments `{"date":"2026-12-07"}`. */
export const DASH_CONTEXTS_EXAMPLE: Record<string, unknown> = {
  "items": [
    {
      "t": "2026-12-07T12:00:00.000Z",
      "callId": "80e54aaf1479",
      "client": "claude-code",
      "session": "sess-example",
      "persona": "start",
      "configHash": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      "params": {},
      "outcome": "ok",
      "budget": {
        "limit": 20000,
        "used": 1555,
        "cutAt": null
      },
      "sources": [
        {
          "trace": {
            "source": "rules",
            "module": "rules",
            "matched": 3,
            "included": 3,
            "expiredCount": 1,
            "expired": [
              "old-rule"
            ]
          },
          "ruleIds": [
            "no-links-in-body",
            "handoff-at-end",
            "handover-is-a-task"
          ]
        },
        {
          "trace": {
            "source": "state",
            "module": "kind",
            "matched": 1,
            "cutByLimit": 0,
            "included": 1,
            "omitted": 0,
            "blocked": false
          },
          "included": [
            [
              "state",
              "s0001",
              "238c0ed50090"
            ]
          ],
          "omitted": []
        },
        {
          "trace": {
            "source": "due-deadlines",
            "module": "kind",
            "matched": 1,
            "cutByLimit": 0,
            "included": 1,
            "omitted": 0,
            "blocked": false
          },
          "included": [
            [
              "deadlines",
              "d0005",
              "1fe8b2fc0040"
            ]
          ],
          "omitted": []
        },
        {
          "trace": {
            "source": "last-handoffs",
            "module": "kind",
            "matched": 5,
            "cutByLimit": 2,
            "included": 3,
            "omitted": 0,
            "blocked": false
          },
          "included": [
            [
              "handoffs",
              "h0005",
              "cb25a249ff0b"
            ],
            [
              "handoffs",
              "h0004",
              "a81bd9b3afcb"
            ],
            [
              "handoffs",
              "h0003",
              "088ec9b57cf5"
            ]
          ],
          "omitted": []
        },
        {
          "trace": {
            "source": "open-tasks",
            "module": "kind",
            "matched": 2,
            "cutByLimit": 0,
            "included": 2,
            "omitted": 0,
            "blocked": false
          },
          "included": [
            [
              "tasks",
              "t0001",
              "9bc2a66ca649"
            ],
            [
              "tasks",
              "t0003",
              "9a04dc0d541e"
            ]
          ],
          "omitted": []
        }
      ]
    }
  ],
  "total": 1,
  "skipped": 0,
  "truncated": false
};

export const DASH_CONTEXTS_EXAMPLE_ARGS = {"date":"2026-12-07"} as const;

/** `dash_hours` (copied 2026-12-09), example arguments `{"date":"2026-12-07"}`. */
export const DASH_HOURS_EXAMPLE: Record<string, unknown> = {
  "date": "2026-12-07",
  "partial": true,
  "log": "found",
  "gapMinutes": 15,
  "total": {
    "name": null,
    "ms": 4,
    "minutes": 0,
    "blocks": [
      {
        "start": "2026-12-07T11:59:59.996Z",
        "end": "2026-12-07T12:00:00.000Z",
        "startLocal": "11:59",
        "endLocal": "12:00",
        "calls": 3
      }
    ],
    "blocksOmitted": 0,
    "calls": 3,
    "errors": 0,
    "first": "2026-12-07T11:59:59.996Z",
    "last": "2026-12-07T12:00:00.000Z"
  },
  "byCategory": [
    {
      "name": null,
      "ms": 4,
      "minutes": 0,
      "blocks": [
        {
          "start": "2026-12-07T11:59:59.996Z",
          "end": "2026-12-07T12:00:00.000Z",
          "startLocal": "11:59",
          "endLocal": "12:00",
          "calls": 3
        }
      ],
      "blocksOmitted": 0,
      "calls": 3,
      "errors": 0,
      "first": "2026-12-07T11:59:59.996Z",
      "last": "2026-12-07T12:00:00.000Z"
    }
  ],
  "bySession": [
    {
      "name": "sess-example",
      "ms": 4,
      "minutes": 0,
      "blocks": [
        {
          "start": "2026-12-07T11:59:59.996Z",
          "end": "2026-12-07T12:00:00.000Z",
          "startLocal": "11:59",
          "endLocal": "12:00",
          "calls": 3
        }
      ],
      "blocksOmitted": 0,
      "calls": 3,
      "errors": 0,
      "first": "2026-12-07T11:59:59.996Z",
      "last": "2026-12-07T12:00:00.000Z"
    }
  ],
  "byClient": [
    {
      "name": "claude-code",
      "ms": 4,
      "minutes": 0,
      "blocks": [
        {
          "start": "2026-12-07T11:59:59.996Z",
          "end": "2026-12-07T12:00:00.000Z",
          "startLocal": "11:59",
          "endLocal": "12:00",
          "calls": 2
        }
      ],
      "blocksOmitted": 0,
      "calls": 2,
      "errors": 0,
      "first": "2026-12-07T11:59:59.996Z",
      "last": "2026-12-07T12:00:00.000Z",
      "role": "model"
    },
    {
      "name": "claude-code-hook",
      "ms": 4,
      "minutes": 0,
      "blocks": [
        {
          "start": "2026-12-07T11:59:59.996Z",
          "end": "2026-12-07T12:00:00.000Z",
          "startLocal": "11:59",
          "endLocal": "12:00",
          "calls": 1
        }
      ],
      "blocksOmitted": 0,
      "calls": 1,
      "errors": 0,
      "first": "2026-12-07T11:59:59.996Z",
      "last": "2026-12-07T12:00:00.000Z",
      "role": "hook"
    }
  ],
  "omitted": {
    "sessions": 0,
    "clients": 0
  },
  "skipped": 0,
  "excluded": {
    "recovered": 0,
    "dashboard": 4
  },
  "declared": {
    "state": "none",
    "kind": "daily"
  }
};

export const DASH_HOURS_EXAMPLE_ARGS = {"date":"2026-12-07"} as const;

// ---------- Addons ----------
//
// Conduit's docs/DASHBOARD_API.md has `addons: []` in its `dash_meta` example and no example answer of `task` or `task_help`.
// The examples below are built from the manifests and schemas of Conduit's `examples/addons/synth` and `examples/addons/n8nexport`
// (read 2026-12-09): `addons` entries as `dash_meta` lists them (`{ id, title, version, views }`, views copied from the
// manifests), one `task` answer per addon that fits its result schema, and `task_help` answers in the documented shape. Synthetic data.

/** The args and result schemas of the two example addons' actions (copied from their `schemas/` files; `$schema` kept). */
export const ADDON_SCHEMAS = {
  synth: {
    echo: {
      args: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", additionalProperties: false, required: ["text"], properties: { text: { type: "string", minLength: 1, maxLength: 200 } } },
      result: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", additionalProperties: false, required: ["echoed", "length"], properties: { echoed: { type: "string" }, length: { type: "integer", minimum: 0 } } },
    },
    overview: {
      args: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", additionalProperties: false, required: ["date"], properties: { date: { type: "string", format: "date" } } },
      result: {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        additionalProperties: false,
        required: ["date", "state", "noteCount", "files"],
        properties: { date: { type: "string", format: "date" }, state: { enum: ["ok", "blocked", "unavailable"] }, noteCount: { type: "integer", minimum: 0 }, files: { type: "array", maxItems: 500, items: { type: "string" } } },
      },
    },
  },
  n8nexport: {
    check: {
      args: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", additionalProperties: false, required: ["build"], properties: { build: { type: "string", maxLength: 40, pattern: "^[A-Z][0-9]{3}$" } } },
      result: {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        additionalProperties: false,
        required: ["build", "files", "findings", "truncated"],
        properties: {
          build: { type: "string" },
          files: { type: "integer", minimum: 0 },
          truncated: { type: "boolean" },
          findings: {
            type: "array",
            maxItems: 200,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["rule", "file", "path", "message"],
              properties: { rule: { type: "string", enum: ["invalid-json", "timezone", "placeholder-missing", "value-not-placeholder"] }, file: { type: "string" }, path: { type: "string" }, message: { type: "string" } },
            },
          },
        },
      },
    },
  },
} as const;

/** The two example addons' manifest texts and action roles (from their addon.json). */
export const ADDON_MANIFESTS = {
  synth: {
    title: "Synthetic test addon",
    description:
      "A synthetic addon for tests and for the live check: one model action, one dashboard action with report views, one kind it reads and one folder it lists. It holds no real data.",
    actions: [
      { name: "echo", summary: "Returns the given text and its length (synthetic, model).", roles: ["model"] },
      { name: "overview", summary: "Counts the notes and lists the sample files of a date (synthetic, dashboard).", roles: ["dashboard"] },
    ],
  },
  n8nexport: {
    title: "n8n export check",
    description:
      "Checks the n8n export files of a build in the configured builds folder: the timezone and the placeholders of the workflow. It answers findings with the rule, the file and the JSON path, never a value from the export.",
    actions: [{ name: "check", summary: "Checks the n8n export files of one build (timezone, placeholders); findings only, no values.", roles: ["model", "dashboard"] }],
  },
} as const;

/** `dash_meta.addons` with both example addons enabled (config order: synth, n8nexport). */
export const DASH_META_ADDONS_EXAMPLE: Record<string, unknown>[] = [
  {
    id: "synth",
    title: "Synthetic test addon",
    version: "1.0.0",
    views: [
      {
        id: "overview_cards",
        title: "Overview",
        type: "report",
        action: "overview",
        controls: [{ type: "date", name: "date", label: "Date" }],
        display: {
          type: "cards",
          cards: [
            { label: "Date", pointer: "/date", format: "date" },
            { label: "Notes", pointer: "/noteCount", format: "number" },
          ],
        },
      },
      {
        id: "overview_files",
        title: "Sample files",
        type: "report",
        action: "overview",
        controls: [{ type: "date", name: "date", label: "Date" }],
        display: { type: "list", pointer: "/files" },
      },
    ],
  },
  {
    id: "n8nexport",
    title: "n8n export check",
    version: "1.0.0",
    views: [
      {
        id: "check_report",
        title: "Export check",
        type: "report",
        action: "check",
        controls: [{ type: "text", name: "build", label: "Build" }],
        display: {
          type: "table",
          pointer: "/findings",
          columns: [
            { label: "Rule", pointer: "/rule" },
            { label: "File", pointer: "/file" },
            { label: "Path", pointer: "/path" },
            { label: "Message", pointer: "/message" },
          ],
        },
      },
    ],
  },
];

/** One `task` answer per addon, each fitting its action's result schema. */
export const TASK_EXAMPLES = {
  synth: { args: { addon: "synth", action: "overview", args: { date: "2026-12-08" } }, answer: { date: "2026-12-08", state: "ok", noteCount: 18, files: ["sample-a.txt", "sample-b.txt"] } },
  n8nexport: {
    args: { addon: "n8nexport", action: "check", args: { build: "K018" } },
    answer: {
      build: "K018",
      files: 2,
      truncated: false,
      findings: [
        { rule: "timezone", file: "intake.json", path: "/settings/timezone", message: "the timezone is missing or differs from the expected one" },
        { rule: "placeholder-missing", file: "intake.json", path: "/requiredPlaceholders/0", message: "a required placeholder is not in the file" },
      ],
    },
  },
} as const;

/** `task_help` answers in the documented shape: with `action`, and without it (the dashboard's actions only, by role). */
export const TASK_HELP_ACTION_EXAMPLE: Record<string, unknown> = {
  addon: "n8nexport",
  action: "check",
  summary: "Checks the n8n export files of one build (timezone, placeholders); findings only, no values.",
  args: ADDON_SCHEMAS.n8nexport.check.args,
  result: ADDON_SCHEMAS.n8nexport.check.result,
  effect: "read",
  upload: null,
};
export const TASK_HELP_ADDON_EXAMPLE: Record<string, unknown> = {
  addon: "synth",
  title: "Synthetic test addon",
  description: ADDON_MANIFESTS.synth.description,
  actions: [{ name: "overview", summary: "Counts the notes and lists the sample files of a date (synthetic, dashboard)." }],
};

/** Synthetic upload and jobs views. */
export const UPLOAD_VIEW_EXAMPLE = {
  id: "import_post",
  title: "Import post analytics",
  type: "upload",
  action: "import_post",
  accept: [".xlsx"],
  controls: [
    { type: "text", name: "post", label: "Post id (optional)" },
    { type: "select", name: "window", label: "Window (optional)", options: ["impressions-24h", "impressions-7d"] },
  ],
  display: {
    type: "cards",
    cards: [
      { label: "Post", pointer: "/post", format: "text" },
      { label: "Window", pointer: "/window", format: "text" },
      { label: "Impressions", pointer: "/impressions", format: "number" },
      { label: "Reading", pointer: "/metric/id", format: "text" },
      { label: "Already imported", pointer: "/alreadyImported", format: "text" },
    ],
  },
};

export const UPLOAD_HELP_EXAMPLE = {
  addon: "synthetic",
  action: UPLOAD_VIEW_EXAMPLE.action,
  summary: "Imports a synthetic post analytics file.",
  args: {
    type: "object",
    additionalProperties: false,
    properties: {
      post: { type: "string", pattern: "^[a-z0-9][a-z0-9_-]{0,63}$", maxLength: 64 },
      window: { type: "string", enum: ["impressions-24h", "impressions-7d"] },
    },
  },
  result: {
    type: "object",
    required: ["post", "window", "impressions", "metric", "closed", "alreadyImported"],
    properties: {
      post: { type: "string" }, window: { type: "string" }, impressions: { type: "integer" },
      metric: { type: "object" }, closed: { type: "array" }, alreadyImported: { type: "boolean" },
    },
  },
  effect: "local-write",
  upload: { argument: "file", maxBytes: 262144 },
};

export const JOBS_VIEW_EXAMPLE = {
  id: "jobs_view",
  title: "Jobs",
  type: "jobs",
  action: "start_job",
  cost: "/cost",
  draftAction: "draft_job",
  checkAction: "check_job",
  input: "image",
  draft: [{ label: "Prompt", pointer: "/prompt", format: "text" }, { label: "Audio", pointer: "/audio", format: "boolean" }],
  answers: Object.fromEntries(["accepted", "rejected", "notSent", "running", "done", "failed"].map((branch) =>
    [branch, [{ label: branch === "running" ? "Current progress" : "Service response", pointer: "/detail", format: "text" }]])),
};

export const JOBS_ADDON_ID = "jobdemo";
export const JOBS_ADDON_TITLE = "Synthetic video jobs";

// A synthetic 1 × 1 PNG, assembled from its byte values.
export const JOB_INPUT_PNG = Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,4,0,0,0,181,28,12,2,
  0,0,0,11,73,68,65,84,120,218,99,252,255,31,0,3,3,2,0,239,162,167,91,0,0,0,0,73,69,78,68,174,66,96,130]);

export const JOBS_LIST_EXAMPLE = {
  truncated: false,
  items: [
    { state: "draft", draft: { prompt: "Drifting clouds" } },
    { state: "draft", draft: { prompt: "Changed image" } },
    { state: "pending", tStart: 1796895900000 },
    { state: "submitted", tStart: 1796895900000, ref: "synthetic-ref", answerOf: "accepted", answer: { detail: "Accepted by the service." } },
    { state: "done", tStart: 1796895900000, ref: "synthetic-ref", answerOf: "done", answer: { detail: "Video saved." }, file: { output: "videos", name: "jobdemo-0123456789abcdef.mp4", bytes: 2048 } },
    { state: "failed", tStart: 1796895900000, ref: "synthetic-ref", answerOf: "failed", answer: { detail: "Rendering failed." } },
    { state: "rejected", tStart: 1796895900000, answerOf: "rejected", answer: { detail: "The service rejected this job." } },
    { state: "refused", tStart: 1796895900000, answerOf: "notSent", answer: { detail: "The estimate expired." } },
    { state: "refused", tStart: 1796895900000, answerOf: "core", answer: { reason: "input-unreadable" } },
    { state: "refused", tStart: 1796895900000, answerOf: "core", answer: { reason: "input-changed" } },
    { state: "uncertain", tStart: 1796895900000 },
    { state: "discarded" },
    { state: "rejected", tStart: 1796895900000, answerOf: "rejected", answerWithheld: true },
    { state: "rejected", tStart: 1796895900000, answer: { detail: "A stored answer from before K4." } },
  ].map(({ draft, ...item }, i) => ({
    addon: JOBS_ADDON_ID, action: JOBS_VIEW_EXAMPLE.draftAction, requestKey: `synthetic-${i}`,
    t: 1796895900000 - i * 60_000, tChanged: 1796895900000,
    draft: { prompt: "Clouds over a quiet field", audio: false, cost: 0.12349, ...draft },
    answer: null, answerWithheld: false, inputSha256: "9".repeat(64), ...item,
  })),
};

export const JOB_INPUT_EXAMPLE = { base64: JOB_INPUT_PNG.toString("base64"), sha256: "9".repeat(64), bytes: JOB_INPUT_PNG.length, matches: true };
