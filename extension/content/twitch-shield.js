(() => {
  'use strict';

  const SHIELD_FLAG = Symbol.for('__67b_twitch_shield__');
  if (window[SHIELD_FLAG]) return;

  const host = (window.location?.hostname || '').toLowerCase();
  const isTwitchHost = host === 'twitch.tv' || host.endsWith('.twitch.tv');
  if (!isTwitchHost) return;

  try {
    Object.defineProperty(window, SHIELD_FLAG, { value: true, enumerable: false });
  } catch {
    return;
  }

  // =========================================================================
  // 1. Worker-Serialized Configuration & Helpers (must stay self-contained!)
  // =========================================================================

  function declareOptions(scope) {
    scope.AdSignifiers = ['stitched-ad', 'EXT-X-CUE-OUT', 'twitch-stitched'];
    scope.AdSegmentURLPatterns = ['/adsquared/', '/_404/', '/processing'];
    scope.ClientID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
    scope.BackupPlayerTypes = ['site-PS4', 'site', 'popout', 'mobile_web', 'embed', 'autoplay'];
    scope.PrerollOnlyBackupPlayerTypes = ['site-PS4'];
    scope.FallbackPlayerType = 'site';
    scope.ForceAccessTokenPlayerType = 'popout';
    scope.ReloadPlayerAfterAd = true;
    scope.ReloadCooldownMs = 30000;
    scope.EarlyReloadPollThreshold = 3;
    scope.TwitchAdUrlRewriteRegex = /(X-TV-TWITCH-AD(?:-[A-Z]+)*-URLS?=")[^"]*(")/g;
    scope.UriAttributeRegex = /URI="([^"]+)"/;
    scope.StreamInfos = Object.create(null);
    scope.StreamInfosByUrl = Object.create(null);
    scope.AdSegmentCache = new Map();
    scope.AllSegmentsAreAdSegments = false;
    scope.GQLDeviceID = null;
    scope.ClientVersion = null;
    scope.ClientSession = null;
    scope.ClientIntegrityHeader = null;
    scope.AuthorizationHeader = undefined;
    scope.V2API = false;
    scope.HasTriggeredPlayerReload = false;
  }

  function createStreamInfo(channelName, encodingsM3u8, usherParams) {
    return {
      ChannelName: channelName,
      UsherParams: usherParams || '',
      EncodingsM3U8: encodingsM3u8,
      Urls: Object.create(null),
      BackupEncodingsM3U8Cache: Object.create(null),
      FailedBackupPlayerTypes: new Map(),
      PinnedBackupPlayerType: null,
      ActiveBackupPlayerType: null,
      RequestedAds: new Set(),
      IsShowingAd: false,
      IsMidroll: false,
      IsUsingModifiedM3U8: false,
      IsStrippingAdSegments: false,
      NumStrippedAdSegments: 0,
      SeenCleanSinceStart: false,
      ConsecutiveAllStrippedPolls: 0,
      LastPlayerReload: 0,
      LastCleanNativeM3U8: null,
      LastCleanNativePlaylistAt: 0,
      RecoverySegments: [],
      RecoverySegmentsAt: 0,
      RecoveryStartSeq: undefined,
      LastAdCachePruneAt: 0,
      LastSeenAt: Date.now(),
    };
  }

  function parseBackupCandidate(candidate) {
    const raw = String(candidate || '');
    let playerType = raw;
    let platform = raw === 'autoplay' ? 'android' : 'web';
    const dash = raw.lastIndexOf('-');
    if (dash > 0) {
      const suffix = raw.slice(dash + 1).toLowerCase();
      if (suffix === 'ps4' || suffix === 'ps5' || suffix === 'android' || suffix === 'ios' || suffix === 'web') {
        platform = suffix;
        playerType = raw.slice(0, dash);
      }
    }
    return { playerType, platform, hasPlatformSuffix: playerType !== raw };
  }

  function hasAdTags(textStr) {
    if (typeof textStr !== 'string' || !textStr) return false;
    for (let i = 0; i < AdSignifiers.length; i++) {
      if (textStr.includes(AdSignifiers[i])) return true;
    }
    return false;
  }

  function removeClientSideAdSlotMarkers(textStr) {
    if (typeof textStr !== 'string' || !textStr.includes('twitch-maf-ad')) return textStr;
    if (!textStr.includes('#EXTINF:') || textStr.includes('#EXT-X-STREAM-INF')) return textStr;
    return textStr.replace(/^#EXT-X-DATERANGE:[^\r\n]*(?:\r?\n|$)/gm, (line) => {
      return line.includes('CLASS="twitch-maf-ad"') ? '' : line;
    });
  }

  function videoCodecFamily(codecs) {
    if (!codecs) return 'unknown';
    const parts = String(codecs).toLowerCase().split(',');
    for (let i = 0; i < parts.length; i++) {
      const c = parts[i].trim();
      if (c.startsWith('avc')) return 'avc';
      if (c.startsWith('hev') || c.startsWith('hvc')) return 'hevc';
      if (c.startsWith('av0')) return 'av1';
    }
    return 'unknown';
  }

  function absolutizePlaylistUris(textStr, baseUrl) {
    if (typeof textStr !== 'string' || !textStr || typeof baseUrl !== 'string' || !baseUrl) {
      return textStr;
    }
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i;
    const resolveUri = (uri) => {
      if (!uri || hasScheme.test(uri)) return uri;
      try {
        return new URL(uri, baseUrl).href;
      } catch {
        return uri;
      }
    };
    const lines = textStr.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.replace(/\r$/, '');
      if (!trimmed) continue;
      if (trimmed.startsWith('#')) {
        if (trimmed.includes('URI="')) {
          lines[i] = line.replace(/URI="([^"]+)"/, (_, uri) => `URI="${resolveUri(uri)}"`);
        }
        continue;
      }
      if (!hasScheme.test(trimmed)) {
        const trailingCr = line.endsWith('\r') ? '\r' : '';
        lines[i] = resolveUri(trimmed) + trailingCr;
      }
    }
    return lines.join('\n');
  }

  function parseAttributes(str) {
    const result = Object.create(null);
    if (!str) return result;
    const parts = str.split(/(?:^|,)((?:[^=]*)=(?:"[^"]*"|[^,]*))/).filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      const x = parts[i];
      const idx = x.indexOf('=');
      if (idx <= 0) continue;
      const key = x.substring(0, idx).trim();
      const value = x.substring(idx + 1).trim();
      const num = Number(value);
      if (!Number.isNaN(num) && value !== '') {
        result[key] = num;
      } else if (value.startsWith('"') && value.endsWith('"')) {
        try {
          result[key] = JSON.parse(value);
        } catch {
          result[key] = value.slice(1, -1);
        }
      } else {
        result[key] = value;
      }
    }
    return result;
  }

  function getStreamUrlForResolution(encodingsM3u8, resolutionInfo) {
    const encodingsLines = String(encodingsM3u8 || '').replaceAll('\r', '').split('\n');
    const targetRes = resolutionInfo?.Resolution || '1920x1080';
    const [targetWidth, targetHeight] = targetRes.split('x').map(Number);
    const targetFamily = videoCodecFamily(resolutionInfo?.Codecs);
    let matchedResolutionUrl = null;
    let matchedFrameRate = false;
    let closestResolutionUrl = null;
    let closestResolutionDifference = Infinity;

    for (let i = 0; i < encodingsLines.length - 1; i++) {
      if (encodingsLines[i].startsWith('#EXT-X-STREAM-INF') && encodingsLines[i + 1].includes('.m3u8')) {
        const attributes = parseAttributes(encodingsLines[i].slice('#EXT-X-STREAM-INF:'.length));
        const resolution = attributes['RESOLUTION'];
        const frameRate = attributes['FRAME-RATE'];
        const candFamily = videoCodecFamily(attributes['CODECS']);
        const codecOk =
          targetFamily === 'unknown' || candFamily === 'unknown' || candFamily === targetFamily;

        if (resolution) {
          if (
            resolution === targetRes &&
            codecOk &&
            (!matchedResolutionUrl || (!matchedFrameRate && frameRate == resolutionInfo?.FrameRate))
          ) {
            matchedResolutionUrl = encodingsLines[i + 1].trim();
            matchedFrameRate = frameRate == resolutionInfo?.FrameRate;
            if (matchedFrameRate) {
              return matchedResolutionUrl;
            }
          }
          const [w, h] = String(resolution).split('x').map(Number);
          if (Number.isFinite(w) && Number.isFinite(h)) {
            const diff = Math.abs(w * h - targetWidth * targetHeight) + (codecOk ? 0 : 1e9);
            if (diff < closestResolutionDifference) {
              closestResolutionUrl = encodingsLines[i + 1].trim();
              closestResolutionDifference = diff;
            }
          }
        } else if (!closestResolutionUrl) {
          closestResolutionUrl = encodingsLines[i + 1].trim();
        }
      }
    }
    return matchedResolutionUrl || closestResolutionUrl;
  }

  async function fetchWithTimeout(realFetch, url, timeoutMs) {
    if (typeof AbortController !== 'function') {
      return realFetch(url);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      try {
        controller.abort();
      } catch {
        // Ignore
      }
    }, timeoutMs);
    try {
      return await realFetch(url, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function gqlRequest(body) {
    if (!GQLDeviceID) {
      const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
      let id = '';
      for (let i = 0; i < 32; i++) {
        id += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      GQLDeviceID = id;
    }
    const headers = {
      'Client-ID': ClientID,
      'X-Device-Id': GQLDeviceID,
      'Content-Type': 'text/plain;charset=UTF-8',
      ...(AuthorizationHeader ? { Authorization: AuthorizationHeader } : {}),
      ...(ClientIntegrityHeader ? { 'Client-Integrity': ClientIntegrityHeader } : {}),
      ...(ClientVersion ? { 'Client-Version': ClientVersion } : {}),
      ...(ClientSession ? { 'Client-Session-Id': ClientSession } : {}),
    };
    return new Promise((resolve, reject) => {
      const requestId = Math.random().toString(36).substring(2, 15);
      const timeoutId = setTimeout(() => {
        if (pendingFetchRequests.has(requestId)) {
          pendingFetchRequests.delete(requestId);
          reject(new Error('FetchRequest timed out'));
        }
      }, 15000);
      pendingFetchRequests.set(requestId, { resolve, reject, timeoutId });
      postMessage({
        key: 'FetchRequest',
        value: {
          id: requestId,
          url: 'https://gql.twitch.tv/gql',
          options: {
            method: 'POST',
            body: JSON.stringify(body),
            headers,
          },
        },
      });
    });
  }

  function getAccessToken(channelName, candidate) {
    const parsed = parseBackupCandidate(candidate);
    const body = {
      operationName: 'PlaybackAccessToken',
      variables: {
        isLive: true,
        login: channelName,
        isVod: false,
        vodID: '',
        playerType: parsed.playerType,
        platform: parsed.platform,
      },
      extensions: {
        persistedQuery: {
          version: 1,
          sha256Hash: 'ed230aa1e33e07eebb8928504583da78a5173989fadfb1ac94be06a04f3cdbe9',
        },
      },
    };
    return gqlRequest(body);
  }

  function stripAdSegments(textStr, stripAllSegments, streamInfo) {
    let hasStrippedAdSegments = false;
    let inCueOut = false;
    const liveSegments = [];
    const lines = String(textStr || '').split(/\r?\n/);
    const outLines = [];
    const newAdUrl = 'https://twitch.tv';

    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];

      if (line.includes('EXT-X-CUE-OUT')) {
        inCueOut = true;
      } else if (line.includes('EXT-X-CUE-IN')) {
        inCueOut = false;
      }

      line = line.replaceAll(TwitchAdUrlRewriteRegex, `$1${newAdUrl}$2`);
      if (line.includes('ADVERIFICATIONS=')) {
        line = line.replace(
          /([A-Z0-9-]*ADVERIFICATIONS=")[^"]*(")/g,
          '$1eyJWZXJpZmljYXRpb24iOltdfQ==$2',
        );
      }

      const isLiveSegment = line.includes(',live');
      const nextLine = i + 1 < lines.length ? lines[i + 1] : '';
      const nextMatchesAdPattern =
        nextLine && AdSegmentURLPatterns.some((p) => nextLine.includes(p));

      if (
        i + 1 < lines.length &&
        line.startsWith('#EXTINF') &&
        (!isLiveSegment || stripAllSegments || AllSegmentsAreAdSegments || inCueOut || nextMatchesAdPattern)
      ) {
        if (nextLine) {
          if (!AdSegmentCache.has(nextLine)) {
            streamInfo.NumStrippedAdSegments++;
          }
          AdSegmentCache.set(nextLine, Date.now());
        }
        hasStrippedAdSegments = true;
        i++; // Skip segment URL as well
        continue;
      }

      if (i + 1 < lines.length && line.startsWith('#EXTINF') && isLiveSegment) {
        liveSegments.push({ extinf: line, url: nextLine });
        outLines.push(line);
        continue;
      }

      if (line.startsWith('#EXT-X-PART:')) {
        const partUriMatch = line.match(UriAttributeRegex);
        const partUri = partUriMatch ? partUriMatch[1] : '';
        if (
          partUri &&
          (AdSegmentCache.has(partUri) || AdSegmentURLPatterns.some((p) => partUri.includes(p)))
        ) {
          AdSegmentCache.set(partUri, Date.now());
          hasStrippedAdSegments = true;
          continue;
        }
      } else if (
        line.startsWith('#EXT-X-TWITCH-PREFETCH:') ||
        line.startsWith('#EXT-X-PRELOAD-HINT:')
      ) {
        let hintUrl = '';
        if (line.startsWith('#EXT-X-TWITCH-PREFETCH:')) {
          hintUrl = line.substring('#EXT-X-TWITCH-PREFETCH:'.length).trim();
        } else {
          const hintMatch = line.match(UriAttributeRegex);
          hintUrl = hintMatch ? hintMatch[1] : '';
        }
        if (
          hintUrl &&
          (AdSegmentCache.has(hintUrl) || AdSegmentURLPatterns.some((p) => hintUrl.includes(p)))
        ) {
          AdSegmentCache.set(hintUrl, Date.now());
          hasStrippedAdSegments = true;
          continue;
        }
      }

      // Drop DATERANGE stitched-ad marker lines so player UI does not enter ad mode
      if (
        line.startsWith('#EXT-X-DATERANGE:') &&
        (line.includes('stitched-ad') || line.includes('twitch-stitched'))
      ) {
        hasStrippedAdSegments = true;
        continue;
      }

      outLines.push(line);
    }

    if (liveSegments.length > 0 && !hasAdTags(textStr)) {
      streamInfo.RecoverySegments = liveSegments.slice(-4);
      streamInfo.RecoverySegmentsAt = Date.now();
    } else if (liveSegments.length > 0 && hasStrippedAdSegments) {
      streamInfo.RecoverySegments = liveSegments.slice(-4);
      streamInfo.RecoverySegmentsAt = Date.now();
    }

    if (hasStrippedAdSegments && liveSegments.length === 0) {
      streamInfo.ConsecutiveAllStrippedPolls = (streamInfo.ConsecutiveAllStrippedPolls || 0) + 1;

      const now = Date.now();
      const snapshotAge = streamInfo.LastCleanNativePlaylistAt
        ? now - streamInfo.LastCleanNativePlaylistAt
        : Infinity;
      const recentReloadReentry =
        streamInfo.LastPlayerReload && now - streamInfo.LastPlayerReload < 8000;

      if (
        streamInfo.LastCleanNativeM3U8 &&
        snapshotAge <= 1500 &&
        !recentReloadReentry &&
        !hasAdTags(streamInfo.LastCleanNativeM3U8)
      ) {
        streamInfo.IsStrippingAdSegments = true;
        return streamInfo.LastCleanNativeM3U8;
      }

      const recoveryAgeMs = now - (streamInfo.RecoverySegmentsAt || 0);
      if (streamInfo.RecoverySegments && streamInfo.RecoverySegments.length > 0 && recoveryAgeMs <= 30000) {
        for (let j = 0; j < streamInfo.RecoverySegments.length; j++) {
          outLines.push(streamInfo.RecoverySegments[j].extinf);
          outLines.push(streamInfo.RecoverySegments[j].url);
        }
      }
    } else if (liveSegments.length > 0) {
      streamInfo.ConsecutiveAllStrippedPolls = 0;
    }

    streamInfo.IsStrippingAdSegments = hasStrippedAdSegments;

    const now = Date.now();
    if (!streamInfo.LastAdCachePruneAt || now - streamInfo.LastAdCachePruneAt > 60000) {
      streamInfo.LastAdCachePruneAt = now;
      AdSegmentCache.forEach((ts, key, map) => {
        if (ts < now - 120000) {
          map.delete(key);
        }
      });
    }

    return outLines.join('\n');
  }

  async function processM3U8(url, textStr, realFetch) {
    let streamInfo = StreamInfosByUrl[url];
    if (!streamInfo) {
      const strippedUrl = url.split('?')[0];
      streamInfo = StreamInfosByUrl[strippedUrl] || null;
    }
    if (!streamInfo) {
      const keys = Object.keys(StreamInfos);
      if (keys.length === 1) {
        streamInfo = StreamInfos[keys[0]];
      }
    }
    if (!streamInfo) {
      return removeClientSideAdSlotMarkers(textStr);
    }

    streamInfo.LastSeenAt = Date.now();
    if (HasTriggeredPlayerReload) {
      HasTriggeredPlayerReload = false;
      streamInfo.LastPlayerReload = Date.now();
    }

    textStr = removeClientSideAdSlotMarkers(textStr);
    const haveAdTags = hasAdTags(textStr);

    if (haveAdTags) {
      streamInfo.IsMidroll = /"MIDROLL"/i.test(textStr) || Boolean(streamInfo.SeenCleanSinceStart);
      if (!streamInfo.IsShowingAd) {
        streamInfo.IsShowingAd = true;
        postMessage({
          key: 'UpdateAdBlockBanner',
          isMidroll: streamInfo.IsMidroll,
          hasAds: true,
          isStrippingAdSegments: false,
          numStrippedAdSegments: streamInfo.NumStrippedAdSegments,
        });
      }

      if (!streamInfo.IsMidroll) {
        const lines = textStr.replaceAll('\r', '').split('\n');
        for (let i = 0; i < lines.length - 1; i++) {
          if (lines[i].startsWith('#EXTINF') && !lines[i].includes(',live')) {
            const segUrl = lines[i + 1].trim();
            if (segUrl && !streamInfo.RequestedAds.has(segUrl)) {
              streamInfo.RequestedAds.add(segUrl);
              try {
                realFetch(segUrl).then((r) => r.blob?.().catch?.(() => {})).catch(() => {});
              } catch {
                // Ignore
              }
              break;
            }
          }
        }
      }

      const currentResolution =
        streamInfo.Urls[url] || streamInfo.Urls[url.split('?')[0]] || { Resolution: '1920x1080', Codecs: '' };

      let candidates = BackupPlayerTypes.slice();
      if (streamInfo.IsMidroll) {
        candidates = candidates.filter((c) => !PrerollOnlyBackupPlayerTypes.includes(c));
      }
      if (
        streamInfo.PinnedBackupPlayerType &&
        candidates.includes(streamInfo.PinnedBackupPlayerType) &&
        streamInfo.PinnedBackupPlayerType !== 'autoplay'
      ) {
        candidates = [
          streamInfo.PinnedBackupPlayerType,
          ...candidates.filter((c) => c !== streamInfo.PinnedBackupPlayerType),
        ];
      }

      const now = Date.now();
      let backupPlayerType = null;
      let backupM3u8 = null;
      let fallbackM3u8 = null;
      let fallbackPlayerType = null;

      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        const failedAt = streamInfo.FailedBackupPlayerTypes.get(candidate);
        if (failedAt && now - failedAt < 60000) continue;

        let encodingsM3u8 = streamInfo.BackupEncodingsM3U8Cache[candidate];
        if (!encodingsM3u8) {
          try {
            const accessTokenResponse = await getAccessToken(streamInfo.ChannelName, candidate);
            if (accessTokenResponse && accessTokenResponse.status === 200) {
              const accessTokenJson = await accessTokenResponse.json();
              const spat = accessTokenJson?.data?.streamPlaybackAccessToken;
              if (spat && spat.signature && spat.value) {
                const urlInfo = new URL(
                  `https://usher.ttvnw.net/api/${V2API ? 'v2/' : ''}channel/hls/${streamInfo.ChannelName}.m3u8${streamInfo.UsherParams}`,
                );
                urlInfo.searchParams.set('sig', spat.signature);
                urlInfo.searchParams.set('token', spat.value);
                const parsedCandidate = parseBackupCandidate(candidate);
                if (parsedCandidate.hasPlatformSuffix) {
                  urlInfo.searchParams.set('player_type', parsedCandidate.playerType);
                }
                const encodingsResp = await fetchWithTimeout(realFetch, urlInfo.href, 8000);
                if (encodingsResp && encodingsResp.status === 200) {
                  encodingsM3u8 = await encodingsResp.text();
                  streamInfo.BackupEncodingsM3U8Cache[candidate] = encodingsM3u8;
                } else {
                  streamInfo.FailedBackupPlayerTypes.set(candidate, Date.now());
                }
              } else {
                streamInfo.FailedBackupPlayerTypes.set(candidate, Date.now());
              }
            } else {
              streamInfo.FailedBackupPlayerTypes.set(candidate, Date.now());
            }
          } catch {
            streamInfo.FailedBackupPlayerTypes.set(candidate, Date.now());
          }
        }

        if (encodingsM3u8) {
          try {
            const streamM3u8Url = getStreamUrlForResolution(encodingsM3u8, currentResolution);
            if (streamM3u8Url) {
              const streamResp = await fetchWithTimeout(realFetch, streamM3u8Url, 8000);
              if (streamResp && streamResp.status === 200) {
                let m3u8Text = await streamResp.text();
                m3u8Text = removeClientSideAdSlotMarkers(m3u8Text);
                if (m3u8Text) {
                  const absText = absolutizePlaylistUris(m3u8Text, streamM3u8Url);
                  if (candidate === FallbackPlayerType && !fallbackM3u8) {
                    fallbackM3u8 = absText;
                    fallbackPlayerType = candidate;
                  }
                  if (!hasAdTags(absText)) {
                    backupPlayerType = candidate;
                    backupM3u8 = absText;
                    if (candidate !== 'autoplay') {
                      streamInfo.PinnedBackupPlayerType = candidate;
                    }
                    break;
                  }
                }
              }
            }
          } catch {
            // Ignore failed candidate poll
          }
        }

        streamInfo.BackupEncodingsM3U8Cache[candidate] = null;
      }

      if (!backupM3u8 && fallbackM3u8) {
        backupM3u8 = fallbackM3u8;
        backupPlayerType = fallbackPlayerType;
      }

      if (backupM3u8) {
        textStr = backupM3u8;
        streamInfo.IsUsingModifiedM3U8 = true;
        streamInfo.ActiveBackupPlayerType = backupPlayerType;
      }

      textStr = stripAdSegments(textStr, false, streamInfo);

      if (
        streamInfo.ConsecutiveAllStrippedPolls >= EarlyReloadPollThreshold &&
        Date.now() - (streamInfo.LastPlayerReload || 0) >= ReloadCooldownMs
      ) {
        streamInfo.ConsecutiveAllStrippedPolls = 0;
        streamInfo.LastPlayerReload = Date.now();
        streamInfo.BackupEncodingsM3U8Cache = Object.create(null);
        postMessage({ key: 'ReloadPlayer' });
      }
    } else {
      streamInfo.SeenCleanSinceStart = true;
      streamInfo.ConsecutiveAllStrippedPolls = 0;
      streamInfo.LastCleanNativeM3U8 = textStr;
      streamInfo.LastCleanNativePlaylistAt = Date.now();

      if (streamInfo.IsShowingAd) {
        const wasUsingModified = streamInfo.IsUsingModifiedM3U8;
        streamInfo.IsShowingAd = false;
        streamInfo.IsMidroll = false;
        streamInfo.IsStrippingAdSegments = false;
        streamInfo.NumStrippedAdSegments = 0;
        streamInfo.ActiveBackupPlayerType = null;
        streamInfo.IsUsingModifiedM3U8 = false;
        streamInfo.BackupEncodingsM3U8Cache = Object.create(null);
        streamInfo.FailedBackupPlayerTypes.clear();

        if (
          (wasUsingModified || ReloadPlayerAfterAd) &&
          Date.now() - (streamInfo.LastPlayerReload || 0) >= 8000
        ) {
          streamInfo.LastPlayerReload = Date.now();
          postMessage({ key: 'ReloadPlayer' });
        }
      }
    }

    postMessage({
      key: 'UpdateAdBlockBanner',
      isMidroll: streamInfo.IsMidroll,
      hasAds: streamInfo.IsShowingAd,
      isStrippingAdSegments: streamInfo.IsStrippingAdSegments,
      numStrippedAdSegments: streamInfo.NumStrippedAdSegments,
    });

    return textStr;
  }

  function hookWorkerFetch() {
    const BLANK_MP4_B64 =
      'AAAAKGZ0eXBtcDQyAAAAAWlzb21tcDQyZGFzaGF2YzFpc282aGxzZgAABEltb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAYagAAAAAAABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADAAABqHRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAURtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAALuAAAAAAFXEAAAAAAAtaGRscgAAAAAAAAAAc291bgAAAAAAAAAAAAAAAFNvdW5kSGFuZGxlcgAAAADvbWluZgAAABBzbWhkAAAAAAAAAAAAAAAkZGluZgAAABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAACzc3RibAAAAGdzdHNkAAAAAAAAAAEAAABXbXA0YQAAAAAAAAABAAAAAAAAAAAAAgAQAAAAALuAAAAAAAAzZXNkcwAAAAADgICAIgABAASAgIAUQBUAAAAAAAAAAAAAAAWAgIACEZAGgICAAQIAAAAQc3R0cwAAAAAAAAAAAAAAEHN0c2MAAAAAAAAAAAAAABRzdHN6AAAAAAAAAAAAAAAAAAAAEHN0c28AAAAAAAAAAAAAAeV0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAoAAAAFoAAAAAAGBbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAA9CQAAAAABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABLG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAOxzdGJsAAAAoHN0c2QAAAAAAAAAAQAAAJBhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAoABaABIAAAASAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAOmF2Y0MBTUAe/+EAI2dNQB6WUoFAX/LgLUBAQFAAAD6AAA6mDgAAHoQAA9CW7y4KAQAEaOuPIAAAABBzdHRzAAAAAAAAAAAAAAAQc3RzYwAAAAAAAAAAAAAAFHN0c3oAAAAAAAAAAAAAAAAAAAAQc3RjbwAAAAAAAAAAAAAASG12ZXgAAAAgdHJleAAAAAAAAAABAAAAAQAAAC4AAAAAAoAAAAAAACB0cmV4AAAAAAAAAAIAAAABAACCNQAAAAACQAAA';
    let BLANK_MP4 = null;
    try {
      const bin = atob(BLANK_MP4_B64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      BLANK_MP4 = new Blob([bytes], { type: 'video/mp4' });
    } catch {
      BLANK_MP4 = new Blob([], { type: 'video/mp4' });
    }

    const realFetch = self.fetch;

    self.fetch = function fetch(input, options) {
      let url = '';
      if (typeof input === 'string') {
        url = input;
      } else if (typeof URL !== 'undefined' && input instanceof URL) {
        url = input.href;
      } else if (input && typeof input.url === 'string') {
        url = input.url;
      }

      if (!url) {
        return realFetch.apply(this, arguments);
      }

      if (AdSegmentCache.has(url) || AdSegmentURLPatterns.some((p) => url.includes(p))) {
        return Promise.resolve(
          new Response(BLANK_MP4, {
            status: 200,
            statusText: 'OK',
            headers: { 'Content-Type': 'video/mp4' },
          }),
        );
      }

      if (url.includes('/channel/hls/') && !url.includes('picture-by-picture')) {
        V2API = url.includes('/api/v2/');
        let fetchTarget = input;
        let parsedUrl = null;
        try {
          parsedUrl = new URL(url);
          if (ForceAccessTokenPlayerType && parsedUrl.searchParams.has('parent_domains')) {
            parsedUrl.searchParams.delete('parent_domains');
            url = parsedUrl.toString();
            if (typeof input === 'string') {
              fetchTarget = url;
            }
          }
        } catch {
          // Keep original
        }

        const channelMatch = parsedUrl ? parsedUrl.pathname.match(/([^/]+)(?=\.\w+$)/) : null;
        const channelName = channelMatch ? channelMatch[1] : '';
        const usherParams = parsedUrl ? parsedUrl.search : '';

        return realFetch.call(this, fetchTarget, options).then(async (response) => {
          if (!response || response.status !== 200 || !channelName) return response;
          try {
            const rawText = await response.clone().text();
            const streamInfo = createStreamInfo(channelName, rawText, usherParams);
            StreamInfos[channelName] = streamInfo;

            const lines = rawText.replaceAll('\r', '').split('\n');
            for (let i = 0; i < lines.length - 1; i++) {
              if (lines[i].startsWith('#EXT-X-STREAM-INF') && lines[i + 1].includes('.m3u8')) {
                const attrs = parseAttributes(lines[i].slice('#EXT-X-STREAM-INF:'.length));
                const variantUrl = lines[i + 1].trim();
                const infoObj = {
                  Resolution: attrs['RESOLUTION'] || '1920x1080',
                  FrameRate: attrs['FRAME-RATE'] || 60,
                  Codecs: attrs['CODECS'] || '',
                };
                streamInfo.Urls[variantUrl] = infoObj;
                streamInfo.Urls[variantUrl.split('?')[0]] = infoObj;
                StreamInfosByUrl[variantUrl] = streamInfo;
                StreamInfosByUrl[variantUrl.split('?')[0]] = streamInfo;
              }
            }
          } catch {
            // Preserve native response on parse failure
          }
          return response;
        });
      }

      const isKnownVariant =
        Boolean(StreamInfosByUrl[url]) ||
        Boolean(StreamInfosByUrl[url.split('?')[0]]) ||
        (/video-weaver\./i.test(url) && url.includes('.m3u8'));

      if (isKnownVariant) {
        return realFetch.apply(this, arguments).then(async (response) => {
          if (!response || response.status !== 200) return response;
          try {
            const rawText = await response.clone().text();
            const processed = await processM3U8(url, rawText, realFetch);
            if (processed === rawText) return response;
            const outRes = new Response(processed, {
              status: response.status,
              statusText: response.statusText,
              headers: response.headers,
            });
            try {
              Object.defineProperty(outRes, 'url', { value: response.url || url, configurable: true });
            } catch {
              // Ignore
            }
            return outRes;
          } catch (err) {
            if (err && err.name === 'AbortError') throw err;
            return response;
          }
        });
      }

      return realFetch.apply(this, arguments);
    };
  }

  // =========================================================================
  // 2. Main-Thread Shared State & Native Masking
  // =========================================================================

  let GQLDeviceID = null;
  let ClientVersion = null;
  let ClientSession = null;
  let ClientIntegrityHeader = null;
  let AuthorizationHeader = undefined;
  const ForceAccessTokenPlayerType = 'popout';
  const ReloadCooldownMs = 30000;
  const MinPausePlayDelayMs = 8000;

  let isActivelyStrippingAds = false;
  let lastPlayerReloadAt = 0;
  let lastPausePlayAt = 0;
  let cachedRootNode = null;
  const twitchWorkers = [];
  const injectedBlobUrls = new Set();

  function maskAsNative(fn, name) {
    try {
      if (name) {
        Object.defineProperty(fn, 'name', { value: name, configurable: true });
      }
      Object.defineProperty(fn, 'toString', {
        value: () => `function ${name || ''}() { [native code] }`,
        configurable: true,
      });
    } catch {
      // Ignore
    }
    return fn;
  }

  function postTwitchWorkerMessage(key, value) {
    for (let i = 0; i < twitchWorkers.length; i++) {
      try {
        twitchWorkers[i].postMessage({ key, value });
      } catch {
        // Ignore dead workers
      }
    }
  }

  // =========================================================================
  // 3. Main-Thread CSAI & VOD Ad Request Blocking
  // =========================================================================

  const CSAI_HOST_HINT_RE =
    /(?:edge\.ads\.twitch\.tv|amazon-adsystem\.com|doubleclick\.net|googlesyndication\.com|imasdk\.googleapis\.com|innovid\.com|fwmrm\.net)/i;
  const VOD_AD_HOST_RES = [
    /^(.+\.)?amazon-adsystem\.com$/,
    /^(.+\.)?doubleclick\.net$/,
    /^(.+\.)?googlesyndication\.com$/,
    /^imasdk\.googleapis\.com$/,
    /^edge\.ads\.twitch\.tv$/,
    /^ads\.twitch\.tv$/,
    /^ad-delivery\.twitch\.tv$/,
    /^(.+\.)?innovid\.com$/,
    /^(.+\.)?fwmrm\.net$/,
  ];

  function extractUrl(input) {
    if (typeof input === 'string') return input;
    if (typeof URL !== 'undefined' && input instanceof URL) return input.href;
    if (input && typeof input.url === 'string') return input.url;
    return '';
  }

  function shouldBlockAdRequest(rawUrl) {
    if (!rawUrl || !CSAI_HOST_HINT_RE.test(rawUrl)) return false;
    try {
      const parsed = new URL(rawUrl, window.location.href);
      const h = parsed.hostname.toLowerCase();
      if (
        h === 'gql.twitch.tv' ||
        h === 'usher.ttvnw.net' ||
        h.endsWith('.hls.ttvnw.net') ||
        h.endsWith('.jtvnw.net') ||
        h.endsWith('.twitchcdn.net')
      ) {
        return false;
      }
      return VOD_AD_HOST_RES.some((re) => re.test(h));
    } catch {
      return false;
    }
  }

  // =========================================================================
  // 4. React Player Helpers & Buffering Recovery
  // =========================================================================

  function findReactRootNode() {
    try {
      if (!cachedRootNode || !cachedRootNode.isConnected) {
        cachedRootNode = document.getElementById('root') || null;
      }
      const rootNode = cachedRootNode;
      if (!rootNode) return null;
      if (rootNode._reactRootContainer?._internalRoot?.current) {
        return rootNode._reactRootContainer._internalRoot.current;
      }
      const keys = Object.keys(rootNode);
      for (let i = 0; i < keys.length; i++) {
        if (keys[i].startsWith('__reactContainer$') || keys[i].startsWith('__reactFiber$')) {
          return rootNode[keys[i]];
        }
      }
    } catch {
      // Ignore
    }
    return null;
  }

  function findReactNode(root, constraint, depth = 0, visited = new Set()) {
    if (!root || depth > 250 || visited.has(root)) return null;
    visited.add(root);
    try {
      if (constraint(root)) return root;
    } catch {
      // Ignore
    }
    const child = findReactNode(root.child, constraint, depth + 1, visited);
    if (child) return child;
    return findReactNode(root.sibling, constraint, depth + 1, visited);
  }

  function getPlayerAndState() {
    const reactRoot = findReactRootNode();
    if (!reactRoot) return null;
    const playerWrapper = findReactNode(
      reactRoot,
      (node) => node?.stateNode?.props?.mediaPlayerInstance || node?.props?.mediaPlayerInstance,
    );
    let player =
      playerWrapper?.stateNode?.props?.mediaPlayerInstance ||
      playerWrapper?.props?.mediaPlayerInstance ||
      null;
    if (player?.playerInstance) {
      player = player.playerInstance;
    }
    const stateWrapper = findReactNode(
      reactRoot,
      (node) =>
        (node?.setSrc && node?.setInitialPlaybackSettings) ||
        (node?.stateNode?.setSrc && node?.stateNode?.setInitialPlaybackSettings),
    );
    const playerState = stateWrapper?.stateNode || stateWrapper || null;
    if (!player || !playerState) return null;
    return { player, state: playerState };
  }

  function doTwitchPlayerTask(isPausePlay, isReload) {
    const now = Date.now();
    if (isReload && now - lastPlayerReloadAt < ReloadCooldownMs) {
      return false;
    }
    if (isPausePlay && now - lastPausePlayAt < MinPausePlayDelayMs) {
      return false;
    }

    const pair = getPlayerAndState();
    if (!pair) return false;
    const { player, state } = pair;
    if (player.isPaused?.() || player.core?.paused) return false;

    if (isPausePlay) {
      lastPausePlayAt = now;
      try {
        player.pause?.();
        player.play?.();
      } catch {
        // Ignore
      }
      return true;
    }

    if (isReload) {
      lastPlayerReloadAt = now;
      try {
        if (typeof localStorage !== 'undefined' && player.core?.state) {
          localStorage.setItem('video-muted', JSON.stringify({ default: Boolean(player.core.state.muted) }));
          if (player.core.state.volume !== undefined) {
            localStorage.setItem('volume', String(player.core.state.volume));
          }
          if (player.core.state.quality?.group) {
            localStorage.setItem(
              'video-quality',
              JSON.stringify({ default: player.core.state.quality.group }),
            );
          }
        }
        state.setSrc({ isNewMediaPlayerInstance: true, refreshAccessToken: true });
        postTwitchWorkerMessage('TriggeredPlayerReload', true);
        player.play?.();
      } catch {
        // Ignore
      }
      return true;
    }

    return false;
  }

  try {
    Object.defineProperty(window, 'reloadTwitchPlayer', {
      configurable: true,
      value: () => doTwitchPlayerTask(false, true),
    });
  } catch {
    // Ignore
  }

  // =========================================================================
  // 5. Worker Hook (Intercepts Twitch HLS Worker before revokeObjectURL)
  // =========================================================================

  function buildWorkerScript(twitchBlobUrl, originalWorkerJs) {
    return `
      const pendingFetchRequests = new Map();
      ${hasAdTags.toString()}
      ${removeClientSideAdSlotMarkers.toString()}
      ${videoCodecFamily.toString()}
      ${absolutizePlaylistUris.toString()}
      ${parseAttributes.toString()}
      ${getStreamUrlForResolution.toString()}
      ${fetchWithTimeout.toString()}
      ${parseBackupCandidate.toString()}
      ${getAccessToken.toString()}
      ${gqlRequest.toString()}
      ${stripAdSegments.toString()}
      ${processM3U8.toString()}
      ${hookWorkerFetch.toString()}
      ${declareOptions.toString()}
      ${createStreamInfo.toString()}
      declareOptions(self);
      GQLDeviceID = ${GQLDeviceID ? JSON.stringify(GQLDeviceID) : 'null'};
      ClientVersion = ${ClientVersion ? JSON.stringify(ClientVersion) : 'null'};
      ClientSession = ${ClientSession ? JSON.stringify(ClientSession) : 'null'};
      ClientIntegrityHeader = ${ClientIntegrityHeader ? JSON.stringify(ClientIntegrityHeader) : 'null'};
      AuthorizationHeader = ${AuthorizationHeader ? JSON.stringify(AuthorizationHeader) : 'undefined'};
      self.addEventListener('message', function(e) {
        const d = e && e.data;
        if (!d || typeof d.key !== 'string') return;
        if (d.key === 'UpdateDeviceId') GQLDeviceID = d.value;
        else if (d.key === 'UpdateClientVersion') ClientVersion = d.value;
        else if (d.key === 'UpdateClientSession') ClientSession = d.value;
        else if (d.key === 'UpdateClientIntegrityHeader') ClientIntegrityHeader = d.value;
        else if (d.key === 'UpdateAuthorizationHeader') AuthorizationHeader = d.value;
        else if (d.key === 'TriggeredPlayerReload') HasTriggeredPlayerReload = true;
        else if (d.key === 'FetchResponse') {
          const responseData = d.value;
          if (responseData && pendingFetchRequests.has(responseData.id)) {
            const entry = pendingFetchRequests.get(responseData.id);
            clearTimeout(entry.timeoutId);
            pendingFetchRequests.delete(responseData.id);
            if (responseData.error) {
              entry.reject(new Error(responseData.error));
            } else {
              const nullBody =
                responseData.status === 101 ||
                responseData.status === 204 ||
                responseData.status === 205 ||
                responseData.status === 304;
              const resp = new Response(nullBody ? null : responseData.body, {
                status: responseData.status,
                statusText: responseData.statusText,
                headers: responseData.headers,
              });
              try {
                Object.defineProperty(resp, 'url', { value: responseData.url || '', configurable: true });
                Object.defineProperty(resp, 'redirected', { value: Boolean(responseData.redirected), configurable: true });
                Object.defineProperty(resp, 'type', { value: responseData.type || 'basic', configurable: true });
              } catch {}
              entry.resolve(resp);
            }
          }
        }
      });
      hookWorkerFetch();
      ;
      ${originalWorkerJs}
    `;
  }

  function fetchWorkerSourceSync(url) {
    if (typeof XMLHttpRequest !== 'function') return null;
    try {
      const req = new XMLHttpRequest();
      req.open('GET', url, false);
      if (typeof req.overrideMimeType === 'function') {
        req.overrideMimeType('text/javascript');
      }
      req.send();
      if (req.status === 0 || (req.status >= 200 && req.status < 300)) {
        return req.responseText || '';
      }
    } catch {
      // Ignore XHR errors
    }
    return null;
  }

  const NativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;

  async function relayFetchRequestToWorker(worker, fetchRequest) {
    try {
      const response = await NativeFetch(fetchRequest.url, fetchRequest.options);
      const body = await response.text();
      const headers = {};
      if (response.headers && typeof response.headers.forEach === 'function') {
        response.headers.forEach((v, k) => {
          headers[k] = v;
        });
      } else if (response.headers && typeof response.headers.entries === 'function') {
        Object.assign(headers, Object.fromEntries(response.headers.entries()));
      }
      worker.postMessage({
        key: 'FetchResponse',
        value: {
          id: fetchRequest.id,
          status: response.status,
          statusText: response.statusText || 'OK',
          headers,
          body,
          url: response.url || fetchRequest.url,
          redirected: Boolean(response.redirected),
          type: response.type || 'cors',
        },
      });
    } catch (err) {
      worker.postMessage({
        key: 'FetchResponse',
        value: {
          id: fetchRequest.id,
          error: err?.message || String(err),
        },
      });
    }
  }

  if (typeof URL === 'function' && typeof URL.revokeObjectURL === 'function') {
    const nativeRevoke = URL.revokeObjectURL;
    URL.revokeObjectURL = maskAsNative(function revokeObjectURL(url) {
      if (injectedBlobUrls.has(url)) return;
      return Reflect.apply(nativeRevoke, this, arguments);
    }, 'revokeObjectURL');
  }

  if (typeof window.Worker === 'function') {
    const NativeWorker = window.Worker;

    class GuardedTwitchWorker extends NativeWorker {
      constructor(scriptUrl, options) {
        const rawUrl =
          typeof scriptUrl === 'string'
            ? scriptUrl
            : typeof URL !== 'undefined' && scriptUrl instanceof URL
              ? scriptUrl.href
              : String(scriptUrl || '');

        let isTwitchWorker = false;
        try {
          const parsed = new URL(rawUrl, window.location.href);
          const originHost = parsed.origin.replace(/^https?:\/\//i, '').toLowerCase();
          isTwitchWorker =
            originHost === 'twitch.tv' || originHost.endsWith('.twitch.tv');
        } catch {
          isTwitchWorker = false;
        }

        if (!isTwitchWorker) {
          super(scriptUrl, options);
          return;
        }

        const prefetchedJs = fetchWorkerSourceSync(rawUrl);
        if (!prefetchedJs || prefetchedJs.includes('hookWorkerFetch')) {
          super(scriptUrl, options);
          return;
        }

        const wrappedSource = buildWorkerScript(rawUrl, prefetchedJs);
        const blob = new Blob([wrappedSource], { type: 'text/javascript' });
        const wrappedUrl = URL.createObjectURL(blob);
        injectedBlobUrls.add(wrappedUrl);

        super(wrappedUrl, options);
        twitchWorkers.push(this);

        if (typeof this.addEventListener === 'function') {
          this.addEventListener('message', (e) => {
            const msg = e && e.data;
            if (!msg || typeof msg.key !== 'string') return;
            if (msg.key === 'FetchRequest' && msg.value && NativeFetch) {
              relayFetchRequestToWorker(this, msg.value);
            } else if (msg.key === 'ReloadPlayer') {
              doTwitchPlayerTask(false, true);
            } else if (msg.key === 'PauseResumePlayer') {
              doTwitchPlayerTask(true, false);
            } else if (msg.key === 'UpdateAdBlockBanner') {
              isActivelyStrippingAds = Boolean(msg.hasAds || msg.isStrippingAdSegments);
            }
          });
        }
      }
    }

    try {
      Object.defineProperty(GuardedTwitchWorker, 'name', { value: 'Worker', configurable: true });
      window.Worker = GuardedTwitchWorker;
    } catch {
      // Ignore if Worker is non-configurable
    }
  }

  // =========================================================================
  // 6. Main-Thread window.fetch & XMLHttpRequest Hooks (GQL Token & CSAI/VOD)
  // =========================================================================

  if (typeof window.fetch === 'function') {
    const realFetch = window.fetch;
    const gqlHostHint = /gql\.twitch\.tv/i;

    window.fetch = maskAsNative(function fetch(input, init) {
      const requestUrl = extractUrl(input);

      if (requestUrl && gqlHostHint.test(requestUrl)) {
        try {
          const gqlUrl = new URL(requestUrl, window.location.href);
          if (
            gqlUrl.origin === 'https://gql.twitch.tv' &&
            gqlUrl.pathname === '/gql' &&
            !gqlUrl.username &&
            !gqlUrl.password
          ) {
            let gqlHeaders = null;
            try {
              const rawHeaders =
                init?.headers ??
                (typeof Request !== 'undefined' && input instanceof Request
                  ? input.headers
                  : undefined);
              if (typeof Headers === 'function') {
                gqlHeaders = new Headers(rawHeaders || undefined);
              } else if (rawHeaders && typeof rawHeaders === 'object') {
                gqlHeaders = {
                  get(name) {
                    const lower = name.toLowerCase();
                    for (const [k, v] of Object.entries(rawHeaders)) {
                      if (k.toLowerCase() === lower) return v;
                    }
                    return null;
                  },
                };
              }
            } catch {
              gqlHeaders = null;
            }

            if (gqlHeaders) {
              const deviceId = gqlHeaders.get('X-Device-Id') ?? gqlHeaders.get('Device-ID');
              if (typeof deviceId === 'string' && deviceId && deviceId !== GQLDeviceID) {
                GQLDeviceID = deviceId;
                postTwitchWorkerMessage('UpdateDeviceId', GQLDeviceID);
              }
              const clientVer = gqlHeaders.get('Client-Version');
              if (typeof clientVer === 'string' && clientVer && clientVer !== ClientVersion) {
                ClientVersion = clientVer;
                postTwitchWorkerMessage('UpdateClientVersion', ClientVersion);
              }
              const clientSess = gqlHeaders.get('Client-Session-Id');
              if (typeof clientSess === 'string' && clientSess && clientSess !== ClientSession) {
                ClientSession = clientSess;
                postTwitchWorkerMessage('UpdateClientSession', ClientSession);
              }
              const clientInteg = gqlHeaders.get('Client-Integrity');
              if (typeof clientInteg === 'string' && clientInteg && clientInteg !== ClientIntegrityHeader) {
                ClientIntegrityHeader = clientInteg;
                postTwitchWorkerMessage('UpdateClientIntegrityHeader', ClientIntegrityHeader);
              }
              const auth = gqlHeaders.get('Authorization');
              if (typeof auth === 'string' && auth && auth !== AuthorizationHeader) {
                AuthorizationHeader = auth;
                postTwitchWorkerMessage('UpdateAuthorizationHeader', AuthorizationHeader);
              }
            }

            if (init && typeof init.body === 'string' && init.body.includes('PlaybackAccessToken')) {
              if (init.body.includes('picture-by-picture')) {
                return Promise.resolve(
                  new Response('{"data":{"streamPlaybackAccessToken":null}}', {
                    status: 200,
                    statusText: 'OK',
                    headers: { 'Content-Type': 'application/json' },
                  }),
                );
              }

              if (ForceAccessTokenPlayerType) {
                try {
                  const parsedBody = JSON.parse(init.body);
                  let changed = false;
                  if (Array.isArray(parsedBody)) {
                    for (let i = 0; i < parsedBody.length; i++) {
                      const vars = parsedBody[i]?.variables;
                      if (vars?.playerType && vars.playerType !== ForceAccessTokenPlayerType) {
                        vars.playerType = ForceAccessTokenPlayerType;
                        changed = true;
                      }
                    }
                  } else if (
                    parsedBody?.variables?.playerType &&
                    parsedBody.variables.playerType !== ForceAccessTokenPlayerType
                  ) {
                    parsedBody.variables.playerType = ForceAccessTokenPlayerType;
                    changed = true;
                  }
                  if (changed) {
                    init.body = JSON.stringify(parsedBody);
                  }
                } catch {
                  // Leave non-JSON body intact
                }
              }
            }
          }
        } catch {
          // Ignore URL/header inspect errors
        }
      }

      if (shouldBlockAdRequest(requestUrl)) {
        return Promise.reject(new TypeError('Failed to fetch'));
      }

      return Reflect.apply(realFetch, this, arguments);
    }, 'fetch');
  }

  if (typeof XMLHttpRequest === 'function' && XMLHttpRequest.prototype?.open) {
    const nativeOpen = XMLHttpRequest.prototype.open;
    const nativeSend = XMLHttpRequest.prototype.send;
    const blockedXhrs = new WeakSet();

    XMLHttpRequest.prototype.open = maskAsNative(function open(method, url) {
      const urlStr = typeof url === 'string' ? url : extractUrl(url);
      if (urlStr && shouldBlockAdRequest(urlStr)) {
        blockedXhrs.add(this);
        return Reflect.apply(nativeOpen, this, [method, 'data:text/plain,', true]);
      }
      blockedXhrs.delete(this);
      return Reflect.apply(nativeOpen, this, arguments);
    }, 'open');

    if (typeof nativeSend === 'function') {
      XMLHttpRequest.prototype.send = maskAsNative(function send() {
        if (blockedXhrs.has(this)) {
          try {
            Object.defineProperty(this, 'status', { value: 200, configurable: true });
            Object.defineProperty(this, 'readyState', { value: 4, configurable: true });
            Object.defineProperty(this, 'responseText', { value: '', configurable: true });
          } catch {
            // Ignore
          }
          if (typeof this.onload === 'function') {
            try {
              this.onload();
            } catch {
              // Ignore
            }
          }
          return;
        }
        return Reflect.apply(nativeSend, this, arguments);
      }, 'send');
    }
  }

  // =========================================================================
  // 7. Visibility Guard, Ad Banner/Separate-Video Suppression & Buffer Watchdog
  // =========================================================================

  let savedPrimaryMuted = null;

  function injectTwitchCss() {
    try {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
      if (document.getElementById && document.getElementById('67b-twitch-style')) return;
      const target = document.head || document.documentElement;
      if (!target || typeof target.appendChild !== 'function') return;
      const style = document.createElement('style');
      style.id = '67b-twitch-style';
      style.textContent = `
        .stream-display-ad__wrapper,
        .tw-ad-banner,
        [data-test-selector="ad-banner-default-text"],
        [data-a-target="video-ad-label"],
        [data-a-target="video-ad-countdown"],
        .ads-controller {
          display: none !important;
        }
      `;
      target.appendChild(style);
    } catch {
      // Ignore
    }
  }

  function suppressSeparateAdVideos() {
    try {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
      const videos = document.querySelectorAll('video');
      if (!videos || videos.length === 0) return;

      const pair = getPlayerAndState();
      const primaryVideo = pair?.player?.getHTMLVideoElement?.() || videos[0] || null;

      for (const vid of videos) {
        if (!vid) continue;
        const src = vid.currentSrc || (typeof vid.getAttribute === 'function' ? vid.getAttribute('src') : '') || '';
        let hostMatch = '';
        if (src && !src.startsWith('blob:')) {
          try {
            hostMatch = new URL(src, window.location.href).hostname.toLowerCase();
          } catch {
            hostMatch = '';
          }
        }

        const isAmazonAdVideo =
          hostMatch === 'media-amazon.com' || hostMatch.endsWith('.media-amazon.com');
        const label =
          typeof vid.getAttribute === 'function' ? vid.getAttribute('aria-label') || '' : '';
        const isAdLabel = /\b(?:ad|advertisement|anúncio)\b/i.test(label);
        const isTwitchOwned =
          !hostMatch ||
          hostMatch === 'twitch.tv' ||
          hostMatch.endsWith('.twitch.tv') ||
          hostMatch.endsWith('.ttvnw.net') ||
          hostMatch.endsWith('.jtvnw.net') ||
          hostMatch.endsWith('.twitchcdn.net');

        const isAdVideo = Boolean(isAmazonAdVideo || (!isTwitchOwned && isAdLabel));

        if (isAdVideo && vid !== primaryVideo) {
          if (vid.style?.setProperty) {
            vid.style.setProperty('display', 'none', 'important');
          }
          try {
            vid.muted = true;
            if (!vid.paused && typeof vid.pause === 'function') vid.pause();
          } catch {
            // Ignore
          }
          if (vid.dataset) {
            vid.dataset.t67AdHidden = '1';
          }
        } else if (vid.dataset?.t67AdHidden && !isAdVideo) {
          delete vid.dataset.t67AdHidden;
          if (vid.style?.removeProperty) {
            vid.style.removeProperty('display');
          }
          try {
            vid.muted = false;
          } catch {
            // Ignore
          }
        }
      }

      // Safety fallback: mute primary player only while native ad label is visible
      const adLabel = document.querySelector?.(
        '[data-a-target="video-ad-label"], [data-a-target="video-ad-countdown"]',
      );
      if (primaryVideo) {
        if (adLabel) {
          if (savedPrimaryMuted === null) {
            savedPrimaryMuted = Boolean(primaryVideo.muted);
          }
          primaryVideo.muted = true;
        } else if (savedPrimaryMuted !== null) {
          primaryVideo.muted = savedPrimaryMuted;
          savedPrimaryMuted = null;
        }
      }
    } catch {
      // Ignore
    }
  }

  // Buffer freeze watchdog (live streams stuck after ad transition)
  const bufferState = {
    position: 0,
    bufferedPosition: 0,
    numSame: 0,
    hasStarted: false,
    lastFixAt: 0,
  };

  function runBufferWatchdog() {
    try {
      if (isActivelyStrippingAds) return;
      const now = Date.now();
      if (now - bufferState.lastFixAt < MinPausePlayDelayMs) return;
      const pair = getPlayerAndState();
      if (!pair) return;
      const { player, state } = pair;
      if (state.props?.content?.type !== 'live') return;
      if (player.isPaused?.() || player.getHTMLVideoElement?.()?.ended) return;

      if (player.getState?.() === 'Playing') {
        bufferState.hasStarted = true;
      }
      const pos = player.core?.state?.position;
      const bufPos = player.core?.state?.bufferedPosition;
      const bufDur = player.getBufferDuration?.();

      if (typeof pos === 'number' && typeof bufDur === 'number') {
        if (
          bufferState.hasStarted &&
          (bufferState.position === pos || bufDur < 0.5) &&
          bufferState.bufferedPosition === bufPos &&
          (pos !== 0 || bufPos !== 0 || bufDur !== 0)
        ) {
          bufferState.numSame++;
          if (bufferState.numSame >= 3) {
            bufferState.numSame = 0;
            bufferState.lastFixAt = now;
            doTwitchPlayerTask(true, false);
          }
        } else {
          bufferState.numSame = 0;
        }
        bufferState.position = pos;
        bufferState.bufferedPosition = bufPos;
      }
    } catch {
      // Ignore
    }
  }

  try {
    if (typeof document !== 'undefined') {
      // Prevent Twitch from pausing playback in background tabs during ad boundaries
      if (typeof document.addEventListener === 'function') {
        document.addEventListener(
          'visibilitychange',
          (e) => {
            if (isActivelyStrippingAds && typeof e?.stopImmediatePropagation === 'function') {
              e.stopImmediatePropagation();
            }
          },
          true,
        );
      }

      let scheduled = false;
      const schedule = () => {
        if (scheduled) return;
        scheduled = true;
        const run = () => {
          scheduled = false;
          injectTwitchCss();
          suppressSeparateAdVideos();
        };
        if (typeof queueMicrotask === 'function') queueMicrotask(run);
        else Promise.resolve().then(run);
      };

      if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
        document.addEventListener('DOMContentLoaded', schedule, { once: true });
      } else {
        schedule();
      }

      if (typeof MutationObserver === 'function') {
        const obs = new MutationObserver(() => schedule());
        const root = document.documentElement || document;
        if (root) {
          obs.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'aria-label'] });
        }
      }

      if (typeof window.setInterval === 'function') {
        window.setInterval(runBufferWatchdog, 600);
      }
    }
  } catch {
    // Ignore in minimal test sandboxes
  }
})();
