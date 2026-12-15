const { vol } = require('memfs');
const { MuseLruCache } = require('./');
const delay = t => new Promise(resolve => setTimeout(resolve, t));

describe('MuseLruCache basic tests.', () => {
  beforeEach(() => {
    vol.reset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('Old items out of date are deleted when set is called', async () => {
    const museCache = new MuseLruCache({
      maxMemorySize: 10,
      memoryTtl: 100,
      diskTtl: 200,
      diskLocation: '/tmp/lru-disk-cache',
      diskSaveTimestampsInterval: 50,
      getData: k => {
        return {
          foo1: 'bar1',
          foo2: 'bar2',
          foo3: 'bar3',
        }[k];
      }, // the callback to get the data source, it should return undefined if data not exists
    });

    // None exist item should return undefined
    expect(await museCache.get('foo')).toBeUndefined();

    // diskCache value is only set when museCache gets value from data source
    expect(await museCache.diskCache.get('foo1')).toBeUndefined();
    expect(await museCache.getString('foo1')).toBe('bar1');
    expect(museCache.diskCache.getString('foo1')).toBe('bar1');

    await delay(150);
    // memory ttl reached
    expect(await museCache.memoryCache.get('foo1')).toBeUndefined();
    // disk cache data exists
    expect(await museCache.getString('foo1')).toBe('bar1');
    // After get from disk cache, memory cache is re-filled.
    expect((await museCache.memoryCache.get('foo1')).toString()).toBe('bar1');

    // After get two more values, the mem size has been more than max size, then foo1 doesn't exist in mem cache
    await museCache.get('foo2');
    await museCache.get('foo3');
    expect(await museCache.memoryCache.get('foo1')).toBeUndefined();
  });

  it('throw error when getData callback is null', async () => {
    try {
      new MuseLruCache({
        maxMemorySize: 10,
        memoryTtl: 100,
        diskTtl: 200,
        diskLocation: '/tmp/lru-disk-cache',
        diskSaveTimestampsInterval: 50,
        getData: null,
      });
      expect(true).toBe(false);
    } catch (err) {
      expect(err?.message).toMatch('MuseLruCache needs getData callback to get data.');
    }
  });

  it('returns data from provider when writing the disk cache fails with ENOSPC', async () => {
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const museCache = new MuseLruCache({
      diskLocation: '/tmp/lru-disk-cache',
      getData: async () => Buffer.from('from nuobject'),
    });
    const diskFull = Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    jest.spyOn(museCache.diskCache, 'set').mockImplementation(() => {
      throw diskFull;
    });

    await expect(museCache.get('asset-key')).resolves.toEqual(Buffer.from('from nuobject'));
    expect(museCache.memoryCache.get('asset-key').toString()).toBe('from nuobject');
    expect(museCache.diskWritesDisabled).toBe(true);
    expect(warning).toHaveBeenCalledWith(
      '[MuseLruCache] Disk cache write failed; returning data without disk caching.',
      diskFull,
    );
  });

  it('treats disk read failures as cache misses and loads from the provider', async () => {
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const getData = jest.fn(async () => Buffer.from('from nuobject'));
    const museCache = new MuseLruCache({
      diskLocation: '/tmp/lru-disk-cache',
      getData,
    });
    jest.spyOn(museCache.diskCache, 'has').mockReturnValue(true);
    jest.spyOn(museCache.diskCache, 'get').mockImplementation(() => {
      throw Object.assign(new Error('read failed'), { code: 'EIO' });
    });
    jest.spyOn(museCache.diskCache, 'set').mockImplementation(() => {
      throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    });

    await expect(museCache.get('asset-key')).resolves.toEqual(Buffer.from('from nuobject'));
    expect(getData).toHaveBeenCalledWith('asset-key');
    expect(museCache.diskWritesDisabled).toBe(true);
    expect(warning).toHaveBeenCalledWith(
      '[MuseLruCache] Disk cache read failed; loading from the data provider.',
      expect.objectContaining({ message: 'read failed' }),
    );
  });

  it('force loads from provider even if the disk cache write fails', async () => {
    const museCache = new MuseLruCache({
      diskLocation: '/tmp/lru-disk-cache',
      getData: async () => Buffer.from('fresh from nuobject'),
    });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(museCache.diskCache, 'set').mockImplementation(() => {
      throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    });

    await expect(museCache.get('asset-key', true)).resolves.toEqual(Buffer.from('fresh from nuobject'));
  });
});
