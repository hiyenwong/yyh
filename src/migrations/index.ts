import * as migration_20261208_163358_initial from './20261208_163358_initial';
import * as migration_20261208_163654_media_taxonomy from './20261208_163654_media_taxonomy';
import * as migration_20261208_163945_artworks from './20261208_163945_artworks';
import * as migration_20261208_164102_editorial from './20261208_164102_editorial';
import * as migration_20261209_000034_connect_archive_design from './20261209_000034_connect_archive_design';
import * as migration_20261209_122801_curate_home_page from './20261209_122801_curate_home_page';
import * as migration_20261222_083545_quotes_and_home_drafts from './20261222_083545_quotes_and_home_drafts';
import * as migration_20261222_095534_home_sections from './20261222_095534_home_sections';
import * as migration_20261222_105424_artwork_languages from './20261222_105424_artwork_languages';
import * as migration_20261222_150846_editorial_languages from './20261222_150846_editorial_languages';
import * as migration_20261224_084632_hiy40_feedback_fields from './20261224_084632_hiy40_feedback_fields';
import * as migration_20261226_162208_media_rights_optional from './20261226_162208_media_rights_optional';
import * as migration_20261229_164029_editor_content_assignments from './20261229_164029_editor_content_assignments';
import * as migration_20261230_002700_exhibition_preface from './20261230_002700_exhibition_preface';
import * as migration_20261230_075415_hiy81_autosave_sandbox from './20261230_075415_hiy81_autosave_sandbox';
import * as migration_20261230_124842_home_studio_wechat from './20261230_124842_home_studio_wechat';
import * as migration_20261230_130803_hiy9_mfa_email from './20261230_130803_hiy9_mfa_email';
import * as migration_20261231_040457_article_body_merge from './20261231_040457_article_body_merge';
import * as migration_20261231_043841_hiy118_artwork_relations from './20261231_043841_hiy118_artwork_relations';
import * as migration_20261231_142056_hiy53_published_at_precision from './20261231_142056_hiy53_published_at_precision';
import * as migration_20270101_011923_artwork_body_merge from './20270101_011923_artwork_body_merge';
import * as migration_20270101_084858_publication_gallery_body_merge from './20270101_084858_publication_gallery_body_merge';
import * as migration_20270101_203132_hiy66_about_sections from './20270101_203132_hiy66_about_sections';
import * as migration_20270102_010435_hiy65_biography_body_merge from './20270102_010435_hiy65_biography_body_merge';

export const migrations = [
  {
    up: migration_20261208_163358_initial.up,
    down: migration_20261208_163358_initial.down,
    name: '20261208_163358_initial',
  },
  {
    up: migration_20261208_163654_media_taxonomy.up,
    down: migration_20261208_163654_media_taxonomy.down,
    name: '20261208_163654_media_taxonomy',
  },
  {
    up: migration_20261208_163945_artworks.up,
    down: migration_20261208_163945_artworks.down,
    name: '20261208_163945_artworks',
  },
  {
    up: migration_20261208_164102_editorial.up,
    down: migration_20261208_164102_editorial.down,
    name: '20261208_164102_editorial',
  },
  {
    up: migration_20261209_000034_connect_archive_design.up,
    down: migration_20261209_000034_connect_archive_design.down,
    name: '20261209_000034_connect_archive_design',
  },
  {
    up: migration_20261209_122801_curate_home_page.up,
    down: migration_20261209_122801_curate_home_page.down,
    name: '20261209_122801_curate_home_page',
  },
  {
    up: migration_20261222_083545_quotes_and_home_drafts.up,
    down: migration_20261222_083545_quotes_and_home_drafts.down,
    name: '20261222_083545_quotes_and_home_drafts',
  },
  {
    up: migration_20261222_095534_home_sections.up,
    down: migration_20261222_095534_home_sections.down,
    name: '20261222_095534_home_sections',
  },
  {
    up: migration_20261222_105424_artwork_languages.up,
    down: migration_20261222_105424_artwork_languages.down,
    name: '20261222_105424_artwork_languages',
  },
  {
    up: migration_20261222_150846_editorial_languages.up,
    down: migration_20261222_150846_editorial_languages.down,
    name: '20261222_150846_editorial_languages',
  },
  {
    up: migration_20261224_084632_hiy40_feedback_fields.up,
    down: migration_20261224_084632_hiy40_feedback_fields.down,
    name: '20261224_084632_hiy40_feedback_fields',
  },
  {
    up: migration_20261226_162208_media_rights_optional.up,
    down: migration_20261226_162208_media_rights_optional.down,
    name: '20261226_162208_media_rights_optional',
  },
  {
    up: migration_20261229_164029_editor_content_assignments.up,
    down: migration_20261229_164029_editor_content_assignments.down,
    name: '20261229_164029_editor_content_assignments',
  },
  {
    up: migration_20261230_002700_exhibition_preface.up,
    down: migration_20261230_002700_exhibition_preface.down,
    name: '20261230_002700_exhibition_preface',
  },
  {
    up: migration_20261230_075415_hiy81_autosave_sandbox.up,
    down: migration_20261230_075415_hiy81_autosave_sandbox.down,
    name: '20261230_075415_hiy81_autosave_sandbox',
  },
  {
    up: migration_20261230_124842_home_studio_wechat.up,
    down: migration_20261230_124842_home_studio_wechat.down,
    name: '20261230_124842_home_studio_wechat',
  },
  {
    up: migration_20261230_130803_hiy9_mfa_email.up,
    down: migration_20261230_130803_hiy9_mfa_email.down,
    name: '20261230_130803_hiy9_mfa_email',
  },
  {
    up: migration_20261231_040457_article_body_merge.up,
    down: migration_20261231_040457_article_body_merge.down,
    name: '20261231_040457_article_body_merge',
  },
  {
    up: migration_20261231_043841_hiy118_artwork_relations.up,
    down: migration_20261231_043841_hiy118_artwork_relations.down,
    name: '20261231_043841_hiy118_artwork_relations',
  },
  {
    up: migration_20261231_142056_hiy53_published_at_precision.up,
    down: migration_20261231_142056_hiy53_published_at_precision.down,
    name: '20261231_142056_hiy53_published_at_precision',
  },
  {
    up: migration_20270101_011923_artwork_body_merge.up,
    down: migration_20270101_011923_artwork_body_merge.down,
    name: '20270101_011923_artwork_body_merge',
  },
  {
    up: migration_20270101_084858_publication_gallery_body_merge.up,
    down: migration_20270101_084858_publication_gallery_body_merge.down,
    name: '20270101_084858_publication_gallery_body_merge',
  },
  {
    up: migration_20270101_203132_hiy66_about_sections.up,
    down: migration_20270101_203132_hiy66_about_sections.down,
    name: '20270101_203132_hiy66_about_sections',
  },
  {
    up: migration_20270102_010435_hiy65_biography_body_merge.up,
    down: migration_20270102_010435_hiy65_biography_body_merge.down,
    name: '20270102_010435_hiy65_biography_body_merge',
  },
];
