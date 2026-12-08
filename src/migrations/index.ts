import * as migration_20261208_163358_initial from './20261208_163358_initial';
import * as migration_20261208_163654_media_taxonomy from './20261208_163654_media_taxonomy';

export const migrations = [
  {
    up: migration_20261208_163358_initial.up,
    down: migration_20261208_163358_initial.down,
    name: '20261208_163358_initial',
  },
  {
    up: migration_20261208_163654_media_taxonomy.up,
    down: migration_20261208_163654_media_taxonomy.down,
    name: '20261208_163654_media_taxonomy'
  },
];
