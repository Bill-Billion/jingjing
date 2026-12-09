import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:flutter/services.dart'
    show MethodCall, MethodChannel, PlatformException;
import 'package:flutter_test/flutter_test.dart';
import 'package:jingjingshangri_app/account/account_api.dart';
import 'package:jingjingshangri_app/notices/notices_pages.dart';
import 'package:jingjingshangri_app/operations/identity_notifications.dart';
import 'package:jingjingshangri_app/phase3/phase3_api.dart';
import 'package:jingjingshangri_app/phase3/phase3_file.dart';
import 'package:jingjingshangri_app/phase3/phase3_transfer.dart';
import 'package:jingjingshangri_app/phase3/phase3_transfer_recovery.dart';
import 'package:jingjingshangri_app/phase3/portrait_jpeg.dart';
import 'package:jingjingshangri_app/production/production_models.dart';
import '../account/fake_account_api.dart';
import '../trade/trade_api_test.dart' show buyerSession;
import 'production_fixtures.dart';

const person = '10000000-0000-4000-8000-000000000001';
const avatar = '20000000-0000-4000-8000-000000000001';
const party = '30000000-0000-4000-8000-000000000001';
const account = '40000000-0000-4000-8000-000000000001';
const reviewPath = '/api/v1/artists/phase3/review-assets/$person/$avatar';

void main() {
  test(
      'foundation accepts nullable absence and sends exactly the same key for original PUT recovery',
      () async {
    final path = '${Phase3Api.artist(person, avatar)}/foundation';
    var attempts = 0;
    final adapter = FakeAccountAdapter(handler: (request) {
      final meta = <String, dynamic>{
        'request_id': 'p3-test',
        'actor': {'account_id': account},
        'acting_party': party
      };
      if (request.method == 'GET') return envelopeWithMeta(null, meta);
      expect(request.headers['X-Acting-Party'], party);
      expect(request.headers['If-Match'], '"0"');
      expect(request.headers['Idempotency-Key'], 'app-${'1' * 48}');
      if (++attempts == 1) {
        throw DioException.connectionError(
            requestOptions: request, reason: 'test lost reply');
      }
      return envelopeWithMeta({'object_version': 1, 'status': 'READY'}, meta);
    });
    final api = AccountApi(dio: dioFor(adapter));
    final empty = await api.request('GET', path,
        accountId: account, token: 'test', party: party);
    expect(empty, isEmpty);
    Future<Map<String, dynamic>> write() => api.request('PUT', path,
        accountId: account,
        token: 'test',
        party: party,
        body: {'look_version_id': person, 'voice_version_id': avatar},
        version: 0,
        operationKey: 'app-${'1' * 48}');
    await expectLater(
        write(),
        throwsA(isA<AccountError>()
            .having((error) => error.uncertain, 'uncertain', true)));
    expect((await write())['object_version'], 1);
    expect(attempts, 2);
  });

  test(
      'protected image uses bearer only; protected range checks 206, length and exact bounds',
      () async {
    final adapter = FakeAccountAdapter(handler: (request) {
      expect(request.headers['Authorization'], 'Bearer local-only');
      if (request.path == reviewPath) {
        expect(request.headers['X-Acting-Party'], isNull);
        return ResponseBody.fromBytes([1, 2, 3], 200,
            headers: {
              'content-type': ['image/jpeg']
            });
      }
      expect(request.headers['X-Acting-Party'], party);
      expect(request.headers['Range'], 'bytes=0-2');
      return ResponseBody.fromBytes([4, 5, 6], 206,
          headers: {
            'content-type': ['video/mp4'],
            'content-length': ['3'],
            'content-range': ['bytes 0-2/5'],
          });
    });
    final api = AccountApi(dio: dioFor(adapter));
    expect(await api.readBytes(reviewPath, token: 'local-only'), [1, 2, 3]);
    Future<Uint8List> range(int size) => api.readProductionRange(
          '/api/v1/production/versions/$productionVersionId/content',
          token: 'local-only',
          party: party,
          variant: 'preview',
          start: 0,
          end: 2,
          size: size,
        );
    expect(await range(5), [4, 5, 6]);
    await expectLater(range(6), throwsA(isA<AccountError>()));
  });

  test('handover stops before the next range after visibility changes', () async {
    const limit = 8 * 1024 * 1024;
    final path = '${Phase3Api.project(productionProjectId)}/materials/$avatar/content';
    var checks = 0, requests = 0;
    final adapter = FakeAccountAdapter(handler: (request) {
      requests++;
      expect(request.path, path);
      expect(request.headers['X-Acting-Party'], party);
      expect(request.headers['Range'], 'bytes=0-${limit - 1}');
      return ResponseBody.fromBytes(Uint8List(limit), 206, headers: {
        'content-type': ['audio/wav'],
        'content-length': ['$limit'],
        'content-range': ['bytes 0-${limit - 1}/${limit + 1}'],
      });
    });
    final api = AccountApi(dio: dioFor(adapter));
    await expectLater(api.readHandoverMaterial(path, token: 'isolated', party: party, check: () {
      checks++;
      throw const AccountError(0, 'CONTEXT_CHANGED');
    }), throwsA(isA<AccountError>().having((error) => error.code, 'code', 'CONTEXT_CHANGED')));
    expect((requests, checks), (1, 1));
  });

  test(
      'digest reads 8 MiB slices with a bounded tail and checks the whole file',
      () async {
    final bytes = Uint8List(phase3PartSize + 13);
    bytes[0] = 7;
    bytes[phase3PartSize] = 31;
    final slices = <(int, int)>[], progress = <int>[];
    final file = Phase3File('preview.mp4', bytes.length, (start, end) async {
      slices.add((start, end));
      return Uint8List.sublistView(bytes, start, end);
    });
    expect(await phase3Digest(file, () {}, progress.add),
        sha256.convert(bytes).toString());
    expect(slices, [(0, phase3PartSize), (phase3PartSize, bytes.length)]);
    expect(progress, [phase3PartSize, bytes.length]);
    expect(phase3PartLength(bytes.length, 2), 13);
    expect(
        () => phase3PartLength(bytes.length, 3), throwsA(isA<AccountError>()));
    expect(phase3Policies['PROJECT_FINAL']!.limit, 2000000000);
    expect(phase3Policies['PROJECT_PREVIEW']!.limit, 500000000);
  });

  test(
      'signed storage PUT only accepts storage headers, exact part length and live HTTPS',
      () {
    final now = DateTime.utc(2026, 12, 3);
    final data = <String, dynamic>{
      'url': 'https://private.invalid/upload?s=local-only',
      'method': 'PUT',
      'part_number': 2,
      'expires_at': '2026-12-03T01:00:00Z',
      'headers': {
        'Content-Length': '5',
        'x-oss-security-token': 'storage-scoped'
      },
    };
    expect(signedPhase3Part(data, 2, 5, now: now).headers,
        {'x-oss-security-token': 'storage-scoped'});
    for (final key in [
      'Authorization',
      'Cookie',
      'Idempotency-Key',
      'X-Acting-Party',
      'X-Request-Id'
    ]) {
      expect(
          () => signedPhase3Part({
                ...data,
                'headers': {key: 'private'}
              }, 2, 5, now: now),
          throwsA(isA<AccountError>()));
    }
    expect(() => signedPhase3Part(data, 2, 6, now: now),
        throwsA(isA<AccountError>()));
    expect(
        () => signedPhase3Part(data, 2, 5,
            now: now.add(const Duration(hours: 2))),
        throwsA(isA<AccountError>()));
  });

  test('multipart reopens original start, received slices and completion keys',
      () async {
    final source = Uint8List(phase3PartSize + 3)..[0] = 42;
    final captured = <String, String>{};
    final store = Phase3RecoveryStore(
      read: (key) async => captured[key],
      write: (key, value) async {
        if (value == null) {
          captured.remove(key);
        } else {
          captured[key] = value;
        }
      },
    );
    final accepted = <int>{};
    final signedParts = <int>[];
    final calls = <RequestOptions>[];
    const transferPath = '${Phase3Api.transfers}/$avatar';
    var loseStart = true, losePut = true, loseComplete = true;
    var status = 'UPLOADING';
    Map<String, dynamic> state() => {
          'id': avatar,
          'object_version': status == 'UPLOADING'
              ? 2
              : status == 'VERIFYING'
                  ? 3
                  : 4,
          'status': status,
          'expires_at': '2035-01-01T00:00:00.000Z',
          'part_size': phase3PartSize,
          'received_parts': [
            for (final number in accepted)
              {
                'part_number': number,
                'byte_size': phase3PartLength(source.length, number)
              },
          ],
          'file': status != 'COMPLETE'
              ? null
              : {
                  'record_id': person,
                  'target_kind': 'PRODUCTION',
                  'integrity': 'VERIFIED',
                  'moderation': 'PENDING',
                },
        };
    final fallback = FakeAccountAdapter();
    final adapter = FakeAccountAdapter(handler: (request) {
      if (!request.path.startsWith(Phase3Api.transfers))
        return fallback.defaultReply(request);
      calls.add(request);
      final meta = {
        'request_id': 'test-transfer',
        'actor': {'account_id': accountId},
        'acting_party': personId,
      };
      if (request.path == Phase3Api.transfers) {
        expect(captured, isNotEmpty);
        expect(
            request.data['content_sha256'], sha256.convert(source).toString());
        if (loseStart) {
          loseStart = false;
          throw DioException.connectionError(
              requestOptions: request, reason: 'lost start');
        }
      } else if (request.path.endsWith('/parts')) {
        final number = request.data['part_number'] as int;
        signedParts.add(number);
        return envelopeWithMeta({
          'part_number': number,
          'url': 'https://storage.invalid/$number',
          'method': 'PUT',
          'expires_at': '2035-01-01T00:00:00.000Z',
          'headers': {
            'Content-Length': '${phase3PartLength(source.length, number)}'
          },
        }, meta);
      } else if (request.path.endsWith('/complete')) {
        if (loseComplete) {
          loseComplete = false;
          status = 'VERIFYING';
          throw DioException.connectionError(
              requestOptions: request, reason: 'lost completion');
        }
        status = 'COMPLETE';
      } else {
        expect(request.path, transferPath);
        expect(request.method, 'GET');
      }
      return envelopeWithMeta(state(), meta);
    });
    final session = await buyerSession(adapter);
    Phase3Transfer reselect() => Phase3Transfer(
            Phase3Api(session),
            'PROJECT_FINAL',
            person,
            Phase3File(
                'original.mp4',
                source.length,
                (start, end) async =>
                    Uint8List.sublistView(source, start, end)),
            recovery: store,
            putPart: (uri, headers, bytes, token, progress) async {
          final n = int.parse(uri.pathSegments.single);
          if (n == 2 && losePut) {
            losePut = false;
            throw StateError('storage PUT lost before acceptance');
          }
          accepted.add(n);
        });
    Future<void> run() => reselect().run(CancelToken(), (sent, hashing) {});
    await expectLater(run(), throwsA(isA<AccountError>()));
    await expectLater(run(), throwsStateError);
    await expectLater(run(), throwsA(isA<AccountError>()));
    await run();
    expect(status, 'COMPLETE');
    expect(signedParts, [1, 2, 2]);
    final starts =
        calls.where((request) => request.path == Phase3Api.transfers).toList();
    final finishes =
        calls.where((request) => request.path.endsWith('/complete')).toList();
    expect(starts[0].headers['Idempotency-Key'],
        starts[1].headers['Idempotency-Key']);
    expect(starts[0].data, starts[1].data);
    expect(finishes[0].headers['Idempotency-Key'],
        finishes[1].headers['Idempotency-Key']);
    expect(
        finishes.map((request) => request.headers['If-Match']), ['"2"', '"2"']);
    expect(calls[calls.length - 2].method, 'GET');
    expect((jsonDecode(captured.values.single) as Map).keys,
        unorderedEquals(['startKey', 'mediaKey', 'id', 'finish']));
    expect(captured.values.single, isNot(contains('storage.invalid')));
    expect(captured.values.single, isNot(contains('original.mp4')));
  });

  test('multipart blocks changed source and identity before storage PUT',
      () async {
    final metadata = <String, String>{};
    final store = Phase3RecoveryStore(
      read: (key) async => metadata[key],
      write: (key, value) async => metadata[key] = value!,
    );
    var reads = 0;
    final local = Uint8List.fromList([1, 2, 3]);
    final fallback = FakeAccountAdapter();
    final adapter = FakeAccountAdapter(handler: (request) {
      if (!request.path.startsWith(Phase3Api.transfers))
        return fallback.defaultReply(request);
      final meta = {
        'request_id': 'test-transfer',
        'actor': {'account_id': accountId},
        'acting_party': personId,
      };
      if (request.path.endsWith('/parts')) {
        fail('must check file and identity before signing or uploading');
      }
      return envelopeWithMeta({
        'id': avatar,
        'object_version': 2,
        'status': 'UPLOADING',
        'part_size': phase3PartSize,
        'received_parts': [],
        'expires_at': '2035-01-01T00:00:00.000Z',
      }, meta);
    });
    final session = await buyerSession(adapter);
    final task = Phase3Transfer(
        Phase3Api(session),
        'PROJECT_FINAL',
        person,
        Phase3File('original.mp4', local.length, (start, end) async {
          if (++reads > 1) local[0] = 9;
          return local;
        }),
        recovery: store,
        putPart: (uri, headers, bytes, token, progress) async =>
            fail('must not PUT'));
    await expectLater(
        task.run(CancelToken(), (sent, hashing) {}),
        throwsA(
            isA<AccountError>().having((e) => e.code, 'code', 'FILE_CHANGED')));
    session.select(identity(orgId));
    await expectLater(
        task.run(CancelToken(), (sent, hashing) {}),
        throwsA(isA<AccountError>()
            .having((e) => e.code, 'code', 'CONTEXT_CHANGED')));
    expect(metadata, hasLength(1));
  });

  testWidgets(
      'native journal survives reopening using only minimal checkpoint fields',
      (tester) async {
    const channel = MethodChannel('plugins.flutter.io/path_provider');
    final messenger = tester.binding.defaultBinaryMessenger;
    await tester.runAsync(() async {
      final root = await Directory.systemTemp.createTemp('pm04-test-journal-');
      messenger.setMockMethodCallHandler(channel, (call) async {
        expect(call.method, 'getApplicationSupportDirectory');
        return root.path;
      });
      try {
        final start = TransferCheckpoint('app-${'1' * 48}', id: avatar);
        Future<void> open(
                Future<void> Function(TransferCheckpoint?,
                        Future<void> Function(TransferCheckpoint?))
                    work) =>
            const Phase3RecoveryStore().run(
              endpoint: 'https://test.invalid',
              account: account,
              party: party,
              target: person,
              purpose: 'PROJECT_FINAL',
              size: 23,
              digest: 'f' * 64,
              media: 'video/mp4',
              check: () {},
              work: work,
            );
        await open((saved, write) async {
          expect(saved, isNull);
          await write(start);
        });
        final folder = Directory('${root.path}/pm04_multipart_recovery');
        final file = (await folder.list().single) as File;
        final contents = await file.readAsString();
        expect(contents, isNot(contains('https:')));
        expect(contents, isNot(contains('video/mp4')));
        expect(contents, isNot(contains(account)));
        expect(file.path, isNot(contains('f' * 64)));
        await open((saved, write) async {
          expect(saved?.id, avatar);
          expect(saved?.startKey, start.startKey);
          await write(null);
        });
        expect(await folder.list().isEmpty, isTrue);
      } finally {
        messenger.setMockMethodCallHandler(channel, null);
        await root.delete(recursive: true);
      }
    });
  });

  testWidgets(
      'portrait local bridge checks real JPEG output and byte limits, retaining source',
      (tester) async {
    const channel = MethodChannel('jingjingshangri/portrait_jpeg');
    final messenger = tester.binding.defaultBinaryMessenger;
    final original = Uint8List.fromList([0x89, 80, 78, 71, 13, 10, 26, 10]);
    final jpeg = File('assets/images/artist_5.jpg').readAsBytesSync();
    final file = Phase3File(
        'source.png', original.length, (start, end) async => original);
    Future<Uint8List?> encode(MethodCall call) async {
      expect(call.method, 'encode');
      expect(call.arguments['bytes'], original);
      expect(call.arguments['media'], 'image/png');
      return jpeg;
    }

    await tester.runAsync(() async {
      messenger.setMockMethodCallHandler(channel, encode);
      expect(await normalizePortraitJpeg(file), jpeg);
      expect(original, [0x89, 80, 78, 71, 13, 10, 26, 10]);
      expect(portraitDimensions(6144, 4096), (width: 3072, height: 2048));
      expect(
          () => portraitDimensions(8500, 8500), throwsA(isA<AccountError>()));
      final oversize = Phase3File('source.png', portraitSourceLimit + 1,
          (start, end) async => fail('size must be checked before reading'));
      await expectLater(
          normalizePortraitJpeg(oversize),
          throwsA(isA<AccountError>()
              .having((e) => e.code, 'code', 'PORTRAIT_SOURCE_SIZE')));
      messenger.setMockMethodCallHandler(
          channel, (_) async => Uint8List(portraitJpegLimit + 1));
      await expectLater(
          normalizePortraitJpeg(file),
          throwsA(isA<AccountError>()
              .having((e) => e.code, 'code', 'PORTRAIT_JPEG_OUTPUT')));
      final heic = Uint8List.fromList([0, 0, 0, 20, ...'ftypheic'.codeUnits]);
      messenger.setMockMethodCallHandler(channel, (_) async {
        throw PlatformException(code: 'PORTRAIT_HEIC_UNAVAILABLE');
      });
      await expectLater(
          normalizePortraitJpeg(Phase3File(
              'source.heic', heic.length, (start, end) async => heic)),
          throwsA(isA<AccountError>()
              .having((e) => e.code, 'code', 'PORTRAIT_HEIC_UNAVAILABLE')));
      messenger.setMockMethodCallHandler(channel, null);
    });
  });

  test(
      'multipart production records retain purpose and source without accepting oversized legacy files',
      () {
    final row = productionData('FILE');
    row['data']['media_type'] = 'video/mp4';
    row['data']['byte_size'] = 2000000000;
    expect(() => ProductionRecord.parse(row), throwsA(isA<AccountError>()));
    row['data']['phase3_transfer_id'] = avatar;
    row['data']['upload_origin'] = 'OPERATOR_ASSISTED';
    row['data']['declared_purpose'] = 'PROJECT_FINAL';
    expect(
        ProductionRecord.parse(row).data['upload_origin'], 'OPERATOR_ASSISTED');
    row['data']['declared_purpose'] = 'PROJECT_PREVIEW';
    expect(() => ProductionRecord.parse(row), throwsA(isA<AccountError>()));
  });

  test(
      'pending action requires current approved version and actual buyer; submission depends on published window',
      () {
    final v = ProductionRecord.parse(productionData('VERSION'));
    final pr = ProductionRecord.parse(productionData('PROJECT'));
    final buyer = pr.data['buyer_party_id'] as String;
    expect(productionNotificationAction(v, pr, party: buyer, owner: true),
        isNotNull);
    expect(productionNotificationAction(v, pr, party: buyer, owner: false),
        isNull);
    expect(
        productionNotificationAction(v, pr, party: party, owner: true), isNull);
    final accepted =
        ProductionRecord.parse(productionData('PROJECT', accepted: true));
    expect(productionNotificationAction(v, accepted, party: buyer, owner: true),
        isNull);
    final notice = {
      'accept_submissions': true,
      'valid_from': '2026-12-02T12:00:00Z',
      'valid_until': '2026-12-03T12:00:00Z'
    };
    expect(noticeAcceptsSubmissions(notice, DateTime.utc(2026, 12, 3)), isTrue);
    expect(noticeAcceptsSubmissions(notice, DateTime.utc(2026, 12, 3, 12)),
        isFalse);
    expect(
        noticeAcceptsSubmissions({...notice, 'accept_submissions': false},
            DateTime.utc(2026, 12, 3)),
        isFalse);
  });
}

Dio dioFor(HttpClientAdapter adapter) => Dio(BaseOptions(
      baseUrl: 'http://localhost:4000',
      validateStatus: (_) => true,
    ))
      ..httpClientAdapter = adapter;
