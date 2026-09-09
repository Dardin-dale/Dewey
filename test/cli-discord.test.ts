// eslint-disable-next-line @typescript-eslint/no-var-requires
const { permissionsInteger, PERMISSION_FLAGS } = require('../cli/commands/discord');

describe('invite permissions integer', () => {
  test('covers exactly the permissions the README lists', () => {
    expect(Object.keys(PERMISSION_FLAGS).sort()).toEqual(
      [
        'VIEW_CHANNEL',
        'SEND_MESSAGES',
        'EMBED_LINKS',
        'READ_MESSAGE_HISTORY',
        'USE_APPLICATION_COMMANDS',
        'CREATE_PUBLIC_THREADS',
        'SEND_MESSAGES_IN_THREADS',
      ].sort()
    );
  });

  test('is the OR of the named bits', () => {
    const expected = (1n << 10n) | (1n << 11n) | (1n << 14n) | (1n << 16n) | (1n << 31n) | (1n << 35n) | (1n << 38n);
    expect(permissionsInteger()).toBe(expected);
    expect(permissionsInteger(['SEND_MESSAGES'])).toBe(1n << 11n);
  });
});
