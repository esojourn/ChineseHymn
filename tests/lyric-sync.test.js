'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../css/lyric-sync-core');

function fixture() {
    return {
        version: 1, songId: '05-001', status: 'reviewed',
        source: { file: '05-001圣哉三一歌.jpg', sha256: 'a'.repeat(64), type: 'image' },
        tracks: [{ file: '05-001圣哉三一歌.mp3', sha256: 'b'.repeat(64), duration: 120, offset: 0, reviewed: true }],
        regions: { top: { kind: 'image', top: 0.1, bottom: 0.3 }, bottom: { kind: 'image', top: 0.7, bottom: 0.9 } },
        cues: [{ at: 10, region: 'top', moveStart: 0, transition: 'intro' },
            { at: 30, region: 'bottom' }, { at: 70, region: 'top', moveStart: 50, transition: 'interlude' }]
    };
}

test('a reviewed image can revisit an earlier region after an instrumental interlude', () => {
    const data = fixture();
    assert.deepEqual(Core.validate(data, { reviewed: true }), []);
    assert.deepEqual(Core.locate(data.cues, 45), { from: 1, to: 1, progress: 1, moving: false });
    assert.deepEqual(Core.locate(data.cues, 60), { from: 1, to: 2, progress: 0.5, moving: true });
    assert.deepEqual(Core.locate(data.cues, 70), { from: 2, to: 2, progress: 1, moving: false });
    assert.equal(Core.locate(data.cues, 50).progress, 0);
});

test('only upward returns from an image chorus get one extra second to read', () => {
    const data = fixture();
    data.regions.s6_chorus = data.regions.bottom;
    const chorus = { at: 45, region: 's6_chorus' };
    const verse = { at: 55, region: 'top', transition: 'return' };
    const next = { at: 65, region: 'bottom' };
    const track = { cues: [chorus, verse, next] };
    const adjusted = Core.playbackCues(data, track);
    assert.deepEqual(adjusted, [chorus, { ...verse, at: 54 }, next]);
    assert.equal(Core.locate(adjusted, 54).to, 1);
    assert.equal(verse.at, 55);
    assert.deepEqual(Core.playbackCues(data, {}), data.cues);
    assert.deepEqual(Core.playbackCues({ ...data, source: { type: 'text' } }, track), track.cues);
    assert.deepEqual(Core.playbackCues(data, { cues: [chorus, { ...verse, region: 'bottom' }] })[1].at, 55);

    const movement = { ...verse, moveStart: 50 };
    assert.deepEqual(Core.playbackCues(data, { cues: [chorus, movement] })[1], { ...movement, at: 54, moveStart: 49 });
    const tight = Core.playbackCues(data, { cues: [chorus, { ...verse, at: 45.5 }] });
    assert.ok(tight[1].at > chorus.at && tight[1].at < 45.5);
});

test('image return hints use valid coordinates inside the referenced lyric region', () => {
    const data = fixture();
    data.imageLayout = { mode: 'center-preview', previewFraction: 1,
        returnIndicator: { version: 1, anchors: { top: { x: 0.025, y: 0.2 } } } };
    assert.deepEqual(Core.validate(data), []);
    for (const mutate of [
        d => { d.imageLayout.returnIndicator.version = 2; },
        d => { d.imageLayout.returnIndicator.anchors = []; },
        d => { d.imageLayout.returnIndicator.anchors = {}; },
        d => { d.imageLayout.returnIndicator.anchors.unknown = { x: 0, y: 0.2 }; },
        d => { d.imageLayout.returnIndicator.anchors.top.x = -0.1; },
        d => { d.imageLayout.returnIndicator.anchors.top.y = 0.5; },
        d => { d.imageLayout.returnIndicator.anchors.top.y = NaN; }
    ]) {
        const invalid = structuredClone(data);
        mutate(invalid);
        assert.ok(Core.validate(invalid).includes('图片回滚提示位置无效'));
    }
});

test('numbered-score return hints work with original JSON and preserve the reading data', () => {
    const fs = require('node:fs');
    const data = JSON.parse(fs.readFileSync(require('node:path').join(__dirname, '../data/sync/05-302恩友歌.jpg.json')));
    const original = JSON.stringify(data);
    assert.equal(data.imageLayout.returnIndicator, undefined);
    const second = Core.imageReturnAnchor(data, data.cues.find(cue => cue.region === 's1_v2'));
    const third = Core.imageReturnAnchor(data, data.cues.find(cue => cue.region === 's1_v3'));
    assert.equal(second.x, 0.025);
    assert.ok(Math.abs(second.y - 0.274513) < 0.000001);
    assert.ok(Math.abs(third.y - 0.31189) < 0.000001);
    assert.equal(Core.imageReturnAnchor(data, data.cues[1]), null);
    assert.equal(JSON.stringify(data), original);
    assert.equal(Core.imageReturnAnchor({ ...data, source: { type: 'text' } }, data.cues[4]), null);
});

test('legacy shared systems select the current stanza from equally spaced ink bands', () => {
    const data = { source: { type: 'image' }, regions: { system1: { kind: 'image', top: 0.1, bottom: 0.6 } },
        cues: [1, 2, 3].map(verse => ({ region: 'system1', label: `第${verse}段：第一谱行`, transition: 'return' })) };
    const bands = [
        { top: 0.11, bottom: 0.18, density: 0.1 }, // Staff and stems: too tall for a lyric row.
        ...[0.24, 0.28, 0.32].map(top => ({ top, bottom: top + 0.03, left: 0.1, density: 0.15 })),
        { top: 0.4, bottom: 0.48, density: 0.18 }
    ];
    assert.ok(Math.abs(Core.imageReturnAnchor(data, data.cues[1], bands).y - 0.295) < 0.000001);
    assert.equal(Core.imageReturnAnchor(data, data.cues[1], bands).x, 0.085);
    assert.ok(Math.abs(Core.imageReturnAnchor(data, data.cues[2], bands).y - 0.335) < 0.000001);
    assert.equal(Core.imageReturnAnchor(data, data.cues[1]), null);
    const ambiguous = bands.slice(1, 4).concat(bands.slice(1, 4).map(row => ({ ...row, top: row.top + 0.2, bottom: row.bottom + 0.2 })));
    assert.equal(Core.imageReturnAnchor(data, data.cues[1], ambiguous), null);
});

test('seek and loop lookup is absolute, with no accumulated clock or forward-only cursor', () => {
    const cues = fixture().cues;
    assert.equal(Core.locate(cues, 100).to, 2);
    assert.equal(Core.locate(cues, 0).to, 0);
    assert.equal(Core.locate(cues, 65).progress, Core.ease(0.75));
    assert.equal(Core.locate(cues, 35).to, 1);
});

test('a short interlude still arrives exactly at the next verse boundary', () => {
    const cues = fixture().cues;
    cues[2].moveStart = 69.8;
    assert.ok(Core.locate(cues, 69.9).progress > 0.49);
    assert.equal(Core.locate(cues, 70).progress, 1);
});

test('reject corrupt, overlapping or stale-shaped timelines before playback', () => {
    for (const mutate of [
        d => { d.cues[2].moveStart = 20; },
        d => { d.cues[2].at = 30; },
        d => { d.cues[2].region = 'missing'; },
        d => { d.regions.top.bottom = 2; },
        d => { d.tracks[0].offset = 60; },
        d => { d.source.file = '../escape.jpg'; },
        d => { d.source.sha256 = 'old'; },
        d => { d.tracks[0].reviewed = false; },
        d => { d.cues[0].at = NaN; },
        d => { d.cues = []; }
    ]) {
        const data = fixture(); mutate(data);
        assert.ok(Core.validate(data, { reviewed: true }).length);
    }
});

test('drafts are editable but cannot be enabled for listeners', () => {
    const data = fixture(); data.status = 'draft'; data.cues = [];
    assert.deepEqual(Core.validate(data), []);
    assert.ok(Core.validate(data, { reviewed: true }).length);
});

test('a different arrangement may have a separate timeline without changing its pair', () => {
    const data = fixture();
    data.tracks.push({ ...data.tracks[0], file: '05-001圣哉三一歌-领唱.mp3', duration: 200,
        cues: [{ at: 15, region: 'top' }, { at: 140, region: 'bottom', moveStart: 120 }] });
    assert.deepEqual(Core.validate(data, { reviewed: true }), []);
    data.tracks[1].cues[1].at = 210;
    assert.ok(Core.validate(data, { reviewed: true }).length);
});

test('text normalization is stable across BOM, CRLF and extra blank lines', () => {
    assert.equal(Core.normalizeText('\uFEFF 第一段\r\n\r\n\r\n副歌\r\n '), '第一段\n\n副歌');
    const data = fixture();
    data.source.type = 'text'; data.source.file = '05-001圣哉三一歌.txt';
    data.regions = { top: { kind: 'text', startLine: 0, endLine: 2 }, bottom: { kind: 'text', startLine: 3, endLine: 5 } };
    assert.deepEqual(Core.validate(data, { lineCount: 6 }), []);
    assert.ok(Core.validate(data, { lineCount: 5 }).length);
});

test('visible content stays still, oversized regions align at top and bottom is clamped', () => {
    assert.equal(Core.regionTarget(160, 400, 600, 100, 2000), 100);
    assert.equal(Core.regionTarget(1000, 1700, 600, 100, 2000), 940);
    assert.equal(Core.regionTarget(3000, 3100, 600, 100, 2200), 2200);
    assert.equal(Core.regionTarget(0, 100, 600, 100, 2200), 0);
});

test('bilingual preview keeps both neighbouring pairs visible at both stops', () => {
    const regions = [{ top: 100, bottom: 180 }, { top: 200, bottom: 280 }, { top: 300, bottom: 380 }];
    const edges = [{ index: 1, top: 140, bottom: 240 }, { index: 2, top: 240, bottom: 340 }];
    const targets = Core.previewTargets([0, 180, 360], regions, edges, 320, 1000);
    assert.deepEqual(targets, [0, 140, 240]);
    for (const edge of edges) for (const index of [edge.index - 1, edge.index]) {
        assert.ok(edge.top - targets[index] >= 0);
        assert.ok(edge.bottom - targets[index] <= 320);
    }
});

test('bilingual preview rejects missing, repeated or invalid line boundaries', () => {
    const data = fixture();
    data.source.type = 'text';
    data.regions = { top: { kind: 'text', startLine: 0, endLine: 3 }, bottom: { kind: 'text', startLine: 4, endLine: 7 } };
    data.provenance = { previousLinePreview: { version: 4, indices: [1] } };
    assert.deepEqual(Core.validate(data), []);
    for (const indices of [[0], [1, 1], [3], [1.5]]) {
        data.provenance.previousLinePreview.indices = indices;
        assert.ok(Core.validate(data).length);
    }
    data.provenance.previousLinePreview.indices = [1];
    data.regions.top.endLine = 0;
    assert.ok(Core.validate(data).length);
});

test('score previews allow one-line readings and reject invalid or backward neighbours', () => {
    const data = fixture();
    data.source.type = 'text';
    data.regions = { top: { kind: 'text', startLine: 0, endLine: 0 }, bottom: { kind: 'text', startLine: 2, endLine: 5 } };
    data.provenance = { scoreReadingPreviews: { version: 1, indices: [1] } };
    assert.deepEqual(Core.validate(data), []);
    for (const indices of [[], [0], [1, 1], [3], [1.5]]) {
        data.provenance.scoreReadingPreviews.indices = indices;
        assert.ok(Core.validate(data).length);
    }
    data.provenance.scoreReadingPreviews.indices = [1];
    data.regions.bottom.startLine = 0;
    assert.ok(Core.validate(data).length);
    delete data.provenance.scoreReadingPreviews;
    assert.deepEqual(Core.validate(data), []);
});

test('paired text layout is a complete permutation of original source lines', () => {
    const data = fixture();
    data.source.type = 'text';
    data.regions = { top: { kind: 'text', startLine: 0, endLine: 1 }, bottom: { kind: 'text', startLine: 2, endLine: 3 } };
    data.textLayout = { version: 1, mode: 'paired-verse-lines', lineOrder: [0, 2, 1, 3] };
    data.provenance = { scoreReadingPreviews: { version: 2, indices: [1] } };
    assert.deepEqual(Core.validate(data, { lineCount: 4 }), []);
    for (const order of [[0, 2, 1], [0, 2, 1, 1], [0, 2, 1, 4], [0, 2, 1, 3.5]]) {
        data.textLayout.lineOrder = order;
        assert.ok(Core.validate(data, { lineCount: 4 }).length);
    }
    data.textLayout.lineOrder = [0, 2, 1, 3];
    data.regions.bottom.endLine = 4;
    assert.ok(Core.validate(data, { lineCount: 5 }).length);
    data.regions.bottom.endLine = 3;
    data.source.type = 'image';
    assert.ok(Core.validate(data).length);
});

test('all transition samples stay in bounds and progress monotonically', () => {
    let previous = 0;
    for (let i = 0; i <= 100; i++) {
        const value = Core.ease(i / 100);
        assert.ok(value >= previous && value >= 0 && value <= 1);
        previous = value;
    }
    assert.equal(Core.ease(-1), 0);
    assert.equal(Core.ease(2), 1);
});

test('text centers four-line passages and stays still until the next cue', () => {
    assert.equal(Core.textTarget(600, 800, 700, 3000), 350);
    const cues = [{ at: 10, region: 'verse1' }, { at: 34, region: 'verse2' }];
    for (const time of [10, 15, 22, 33.99]) {
        assert.deepEqual(Core.locate(cues, time), { from: 0, to: 0, progress: 1, moving: false });
    }
    assert.equal(Core.locate(cues, 34).from, 1);
    assert.equal(Core.textTarget(0, 100, 700, 3000), 0);
    assert.equal(Core.textTarget(3000, 3100, 700, 2200), 2200);
    assert.equal(Core.textTarget(600, 1600, 700, 3000), 460);
});

test('image systems move only enough to enter the viewport and then hold', () => {
    const target = Core.regionTarget(500, 750, 600, 100, 2000);
    assert.equal(target, 210);
    assert.equal(Core.regionTarget(500, 750, 600, target, 2000), target);
    assert.equal(Core.regionTarget(200, 400, 600, 500, 2000), 140);
});

test('image preview centers the current system and reveals the following lyrics when space permits', () => {
    // Previously this system sat at the bottom (target 210), hiding the following lyrics.
    assert.equal(Core.imageTarget(500, 750, 900, 600, 2000), 360);
    assert.equal(Core.imageTarget(500, 750, undefined, 600, 2000), 325);
    // Small screens protect the current system even when the preview cannot fit.
    assert.equal(Core.imageTarget(500, 750, 1000, 390, 2000), 461);
    assert.equal(Core.imageTarget(500, 1200, 1400, 390, 2000), 461);
    assert.equal(Core.imageTarget(0, 100, 200, 600, 2000), 0);
    assert.equal(Core.imageTarget(3000, 3100, undefined, 600, 2200), 2200);
});

test('image preview settings are optional and rejected for text or invalid fractions', () => {
    const data = fixture();
    data.imageLayout = { mode: 'center-preview', previewFraction: 0.65 };
    assert.deepEqual(Core.validate(data), []);
    for (const value of [-1, 1.1, NaN, '0.65']) {
        data.imageLayout.previewFraction = value;
        assert.ok(Core.validate(data).length);
    }
    data.imageLayout = null;
    assert.ok(Core.validate(data).length);
    data.imageLayout = { mode: 'center-preview', previewFraction: 0.65 };
    data.source.type = 'text';
    assert.ok(Core.validate(data).length);
});
