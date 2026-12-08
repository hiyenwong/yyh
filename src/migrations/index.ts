import * as migration_20261208_163358_initial from './20261208_163358_initial';
import * as migration_20261208_163654_media_taxonomy from './20261208_163654_media_taxonomy';
import * as migration_20261208_163945_artworks from './20261208_163945_artworks';
import * as migration_20261208_164102_editorial from './20261208_164102_editorial';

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
    name: '20261208_164102_editorial'
  },
];
