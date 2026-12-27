-- HIY-75 / 金句 (quotes) —— 只读识别查询。适用：main c420b5b 的表结构（PR #5 合并前）。
-- 用法（只在备份副本上）： sqlite3 -readonly -header /path/to/backup-copy.db < quotes-leak.sql
-- 口径：对每条金句，把相邻两个“已发布”版本比较；若只有一种语言的文字变了、另一种语言没变，
--       且新文字曾出现在一个“草稿”版本里、之前从未出现在任何已发布版本里，就列出来。
WITH pub AS (
  SELECT v.id, v.parent_id, v.updated_at,
         LAG(v.id) OVER (PARTITION BY v.parent_id ORDER BY v.updated_at, v.id) AS prev_id
  FROM _quotes_v v
  WHERE v.version__status = 'published' AND COALESCE(v.snapshot, 0) = 0
), changed AS (
  SELECT p.parent_id, p.id AS pub_id, p.updated_at, l._locale, l.version_text AS now_text,
         (SELECT version_text FROM _quotes_v_locales WHERE _parent_id = p.prev_id AND _locale = l._locale) AS before_text
  FROM pub p JOIN _quotes_v_locales l ON l._parent_id = p.id
  WHERE p.prev_id IS NOT NULL
)
SELECT c.parent_id AS quote_id, c.pub_id AS published_version, c.updated_at AS published_at,
       c._locale AS language, c.before_text AS text_before, c.now_text AS text_that_went_public
FROM changed c
WHERE COALESCE(c.before_text, '') <> '' AND COALESCE(c.before_text, '') <> COALESCE(c.now_text, '')
  AND EXISTS (SELECT 1 FROM _quotes_v d JOIN _quotes_v_locales dl ON dl._parent_id = d.id
              WHERE d.parent_id = c.parent_id AND d.version__status = 'draft' AND dl._locale = c._locale
                AND dl.version_text = c.now_text AND d.updated_at <= c.updated_at)
  AND NOT EXISTS (SELECT 1 FROM _quotes_v e JOIN _quotes_v_locales el ON el._parent_id = e.id
                  WHERE e.parent_id = c.parent_id AND e.version__status = 'published' AND el._locale = c._locale
                    AND el.version_text = c.now_text AND e.updated_at < c.updated_at)
  AND EXISTS (SELECT 1 FROM changed o WHERE o.pub_id = c.pub_id AND o._locale <> c._locale
              AND COALESCE(o.before_text, '') = COALESCE(o.now_text, ''))
ORDER BY c.parent_id, c.pub_id;
