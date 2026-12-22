# Database

MariaDB 11.4. The tables are defined in [`src/server/schema.ts`](../src/server/schema.ts).
Every table also has `created_at` and `updated_at`. Rows with `deleted_at` are hidden but can be restored.

```mermaid
erDiagram
  users ||--o{ sessions : "signs in with"
  users ||--o{ auth_tokens : receives
  users ||--o{ characters : owns
  users ||--o{ saved_prompts : owns
  blocks |o--o{ saved_prompts : "fills up to 6 slots of"
  content_groups |o--o{ blocks : groups
  blocks |o--o{ images : "is shown by"
  users {
    int id PK
    varchar email UK
    varchar name
    varchar password_hash "null until the invite is accepted"
    enum role "user, admin"
    datetime last_sign_in_at "nullable"
    datetime deleted_at "nullable"
  }
  sessions {
    char token_hash PK
    int user_id FK
    datetime expires_at
  }
  auth_tokens {
    int id PK
    int user_id FK
    enum purpose "invite, reset"
    char token_hash UK
    datetime expires_at
    datetime used_at "nullable"
  }
  characters {
    int id PK
    int user_id FK
    varchar name
    varchar tag "Danbooru tag, can be empty"
    enum gender "female, male"
    varchar hair
    varchar eyes
    text extra_tags
    datetime deleted_at "nullable"
  }
  saved_prompts {
    int id PK
    int user_id FK
    varchar title
    int shot_id FK "nullable"
    int pose_id FK "nullable"
    int gesture_id FK "nullable"
    int expression_id FK "nullable"
    int outfit_id FK "nullable"
    int background_id FK "nullable"
    json character "copy, not a reference"
    text extra_tags
    mediumtext positive_prompt "full text at last save, nullable"
    text negative_prompt
    enum mode "auto, custom"
    mediumtext custom_text "only for custom"
    datetime deleted_at "nullable"
  }
  content_groups {
    int id PK
    enum kind "location, outfit"
    enum gender "only for outfits"
    varchar slug UK
    varchar title
    smallint sort
    datetime deleted_at "nullable"
  }
  blocks {
    int id PK
    int group_id FK "only for backgrounds and outfits"
    enum kind "shot, pose, gesture, expression, background, outfit"
    varchar slug UK
    varchar code UK "nullable, such as A-01"
    varchar title
    text description
    json payload "prompt tags"
    smallint sort
    datetime deleted_at "archived"
  }
  images {
    int id PK
    int block_id FK "null until assigned"
    enum source "static, upload"
    varchar path "unique per source"
    smallint width
    smallint height
    bool is_primary
    datetime deleted_at "nullable"
  }
  login_attempts {
    char key PK "hash of email and address"
    int attempts
    datetime window_started_at
  }
```

- Deleting a user for good also deletes their sessions, links, characters and prompts.
- `login_attempts` has no relation on purpose: it also counts tries for accounts that do not exist.

## Audit views

These read-only views make the data easy to check in a database tool. They show names in place of ids and leave out
password hashes and the hashes of sessions and links. They are defined in
[`src/server/views.ts`](../src/server/views.ts) and refreshed whenever the server starts.

```mermaid
erDiagram
  users ||..|| audit_users : "shown in"
  users ||..o{ audit_sessions : "shown in"
  users ||..o{ audit_characters : "shown in"
  users ||..o{ audit_saved_prompts : "shown in"
  blocks ||..|| audit_content : "shown in"
  images ||..|| audit_images : "shown in"
  audit_users {
    int id
    varchar name
    varchar email
    enum role
    varchar status "active, invited, deactivated"
    datetime last_sign_in_at
    bigint open_sessions
    datetime open_link_until
    bigint characters
    bigint saved_prompts
  }
  audit_sessions {
    varchar user_name
    varchar user_email
    datetime signed_in_at
    datetime extended_at
    datetime expires_at
    bool is_open
  }
  audit_characters {
    int id
    varchar user_name
    varchar user_email
    varchar name
    varchar tag
    enum gender
    varchar hair
    varchar eyes
    text extra_tags
  }
  audit_saved_prompts {
    int id
    varchar user_name
    varchar user_email
    varchar title
    enum mode
    varchar character_name
    varchar character_tag
    varchar shot
    varchar pose
    varchar gesture
    varchar expression
    varchar outfit
    varchar background "location, variant"
    bool has_archived_part
    mediumtext positive_prompt "at last save"
    text negative_prompt
    text extra_tags
  }
  audit_content {
    int id
    enum kind
    varchar code
    varchar group_title
    enum gender
    varchar title
    text description
    bool is_archived
    bigint used_by_prompts
    bigint images
    bool was_edited
  }
  audit_images {
    int id
    enum source
    varchar path
    smallint width
    smallint height
    varchar background "location, variant"
    bool is_primary
  }
```

All except `audit_sessions` also show `created_at`, `updated_at` and `deleted_at`. For example, the prompts saved in the
last week:

```sql
SELECT user_email, title, shot, outfit, background, positive_prompt
FROM audit_saved_prompts
WHERE updated_at > UTC_TIMESTAMP() - INTERVAL 7 DAY
ORDER BY updated_at DESC;
```
