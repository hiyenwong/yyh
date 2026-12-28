-- HIY-75 / 首页 (home_page) —— 只读识别查询。适用：main c420b5b 的表结构（PR #5 合并前）。
-- 用法（只在备份副本上）： sqlite3 -readonly -header /path/to/backup-copy.db < home-leak.sql
-- 口径：把相邻两个“已发布”版本比较；只有一种语言的简介变了、另一种没变，且新文字曾出现在草稿版本里、
--       之前从未出现在任何已发布版本里，就列出来。
WITH pub AS (
  SELECT v.id, v.updated_at,
         LAG(v.id) OVER (ORDER BY v.updated_at, v.id) AS prev_id
  FROM _home_page_v v
  WHERE v.version__status = 'published' AND COALESCE(v.snapshot, 0) = 0
), changed AS (
  SELECT p.id AS pub_id, p.updated_at, l._locale, l.version_introduction AS now_text,
         (SELECT version_introduction FROM _home_page_v_locales WHERE _parent_id = p.prev_id AND _locale = l._locale) AS before_text
  FROM pub p JOIN _home_page_v_locales l ON l._parent_id = p.id
  WHERE p.prev_id IS NOT NULL
)
SELECT c.pub_id AS published_version, c.updated_at AS published_at,
       c._locale AS language, c.before_text AS text_before, c.now_text AS text_that_went_public
FROM changed c
WHERE COALESCE(c.before_text, '') <> '' AND COALESCE(c.before_text, '') <> COALESCE(c.now_text, '')
  AND EXISTS (SELECT 1 FROM _home_page_v d JOIN _home_page_v_locales dl ON dl._parent_id = d.id
              WHERE d.version__status = 'draft' AND dl._locale = c._locale
                AND dl.version_introduction = c.now_text AND d.updated_at <= c.updated_at)
  AND NOT EXISTS (SELECT 1 FROM _home_page_v e JOIN _home_page_v_locales el ON el._parent_id = e.id
                  WHERE e.version__status = 'published' AND el._locale = c._locale
                    AND el.version_introduction = c.now_text AND e.updated_at < c.updated_at)
  AND EXISTS (SELECT 1 FROM changed o WHERE o.pub_id = c.pub_id AND o._locale <> c._locale
              AND COALESCE(o.before_text, '') = COALESCE(o.now_text, ''))
ORDER BY c.pub_id;
