# HIY-40 feedback mapping

Sources: Linear HIY-40–46; read-only feedback PDF /Users/hiyenwong/ai_github/yyh/docs/YYH网站_前端_反馈_20261223.pdf (15 pages, 31 comments).
Design: repository desgin/modao_file (existing version).

| Issue | Feedback | Requirement | Implementation / verification |
| --- | --- | --- | --- |
| HIY-41 | P15-1 | 「此页面的四个板块外框尺寸都是一样的大小，参考墨刀设计稿」 | About page, site globals, media captions; feedback layout + CMS integration |
| HIY-41 | P15-2 | 「1.“quotes”板块；2.板块整体最高点处于右边“Photograph”板块中间；3.需要有正文填写处」 | About page, site globals, media captions; feedback layout + CMS integration |
| HIY-41 | P15-3 | 「缺少此板块信息」 | About page, site globals, media captions; feedback layout + CMS integration |
| HIY-41 | P15-4 | 「1.缺少此板块信息；2.此板块在页面上的位置不对，需要往下移，参考墨刀设计稿」 | About page, site globals, media captions; feedback layout + CMS integration |
| HIY-42 | P4-1 | 「筛选框上下与左边整体上下对齐，参考墨刀设计稿」 | timeline page and archive styles; yearly groups + feedback layout |
| HIY-42 | P4-2 | 「brief前也需要年份」 | timeline page and archive styles; yearly groups + feedback layout |
| HIY-42 | P4-3 | 「除了“NEWS”其他标题英文全部都小写」 | timeline page and archive styles; yearly groups + feedback layout |
| HIY-42 | P14-1 | 「1.外框尺寸过大，具体尺寸可参考墨刀设计稿；2.缺少作品材质信息」 | timeline page and archive styles; yearly groups + feedback layout |
| HIY-42 | P14-2 | 「“more”的位置不对，参考墨刀设计稿」 | timeline page and archive styles; yearly groups + feedback layout |
| HIY-43 | P8-1 | 「文章也需要按年份展示。且每年最多展示两篇，超过两篇点击“more”按年查看（参考墨刀设计稿）」 | timeline/detail pages, archive adapter, Editorial collection; CMS integration + editorial E2E |
| HIY-43 | P9-1 | 「缺少前缀和年份，参考墨刀设计稿」 | timeline/detail pages, archive adapter, Editorial collection; CMS integration + editorial E2E |
| HIY-43 | P9-2 | 「文章需要“图文编辑器”」 | timeline/detail pages, archive adapter, Editorial collection; CMS integration + editorial E2E |
| HIY-43 | P10-1 | 「图片和信息格式不对，参考墨刀设计稿」 | timeline/detail pages, archive adapter, Editorial collection; CMS integration + editorial E2E |
| HIY-43 | P11-1 | 「缺少前缀和其他信息，参考墨刀设计稿」 | timeline/detail pages, archive adapter, Editorial collection; CMS integration + editorial E2E |
| HIY-43 | P12-1 | 「“NEWS”和“literature”页面做法可以保持一致」 | timeline/detail pages, archive adapter, Editorial collection; CMS integration + editorial E2E |
| HIY-43 | P13-1 | 「“NEWS”详情页和“literature”详情页保持一致」 | timeline/detail pages, archive adapter, Editorial collection; CMS integration + editorial E2E |
| HIY-44 | P1-1 | 「所有未选中状态色号#6C6C6C」 | shell styles, locale layout, ViewerNav; shell/feedback E2E (owner replaced #6C6C6C with #606060 for AA contrast, per design director review and owner approval) |
| HIY-44 | P1-2 | 「所有“搜索按钮+中文按钮”最右边和“ARCHIVE”的“E”对齐」 | shell styles, locale layout, ViewerNav; shell/feedback E2E (owner replaced #6C6C6C with #606060 for AA contrast, per design director review and owner approval) |
| HIY-44 | P1-3 | 「所有存在导航栏的页面，导航栏横线以上置顶固定，不随着上下滑动而滑动」 | shell styles, locale layout, ViewerNav; shell/feedback E2E (owner replaced #6C6C6C with #606060 for AA contrast, per design director review and owner approval) |
| HIY-44 | P2-4 | 「所有页面删除此部分」 | shell styles, locale layout, ViewerNav; shell/feedback E2E (owner replaced #6C6C6C with #606060 for AA contrast, per design director review and owner approval) |
| HIY-44 | P7-1 | 「所有页面有“关闭”按钮的，保持在页面置顶固定，不随着上下滑动而滑动」 | shell styles, locale layout, ViewerNav; shell/feedback E2E (owner replaced #6C6C6C with #606060 for AA contrast, per design director review and owner approval) |
| HIY-45 | P7-2 | 「缺少前缀，参考墨刀设计稿」 | detail page, ExpandableText, MediaRail, archive cards; editorial E2E + CMS integration |
| HIY-45 | P7-3 | 「这里需要显示完整“正文”，默认显示8行文字，如有超出，点击“more”查看（参考墨刀设计稿）」 | detail page, ExpandableText, MediaRail, archive cards; editorial E2E + CMS integration |
| HIY-45 | P7-4 | 「展览现场图只在这里展示，“自动轮播”的形式（参考墨刀设计稿）」 | detail page, ExpandableText, MediaRail, archive cards; editorial E2E + CMS integration |
| HIY-45 | P7-5 | 「删除此处」 | detail page, ExpandableText, MediaRail, archive cards; editorial E2E + CMS integration |
| HIY-45 | P7-6 | 「作品外框比例不对，作品图片过小，作品信息过大且缺少作品材质信息（参考墨刀设计稿）」 | detail page, ExpandableText, MediaRail, archive cards; editorial E2E + CMS integration |
| HIY-46 | P2-1 | 「按照墨刀设计稿修改，点按实时刷新筛选」 | works pages, LiveFilters, ZoomImage, ArchiveCard; works/feedback E2E |
| HIY-46 | P2-2 | 「缺少作品材质」 | works pages, LiveFilters, ZoomImage, ArchiveCard; works/feedback E2E |
| HIY-46 | P2-3 | 「按照墨刀设计稿修改，横线以下置顶固定在页面下方，不随上下滑动而滑动」 | works pages, LiveFilters, ZoomImage, ArchiveCard; works/feedback E2E |
| HIY-46 | P3-1 | 「作品信息一个颜色」 | works pages, LiveFilters, ZoomImage, ArchiveCard; works/feedback E2E |
| HIY-46 | P3-2 | 「增加放大缩小按钮」 | works pages, LiveFilters, ZoomImage, ArchiveCard; works/feedback E2E |
