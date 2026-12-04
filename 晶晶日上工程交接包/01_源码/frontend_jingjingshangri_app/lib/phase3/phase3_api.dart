import 'dart:math';
import "dart:typed_data";

import 'package:dio/dio.dart' show CancelToken;

import '../account/account_api.dart';
import '../account/account_session.dart';

const phase3Positions = {
  'FRONT_HALF': '正面半身',
  'FRONT_FULL': '正面全身',
  'SIDE_HEAD': '侧面头肩',
};
const handoverLabels = {
  'RECEIVED': '确认实际收讫',
  'ASSISTED_DISPATCH': '运营记录已交接',
  'ASSISTED_RECEIPT': '运营记录外部团队收讫',
  'REQUEST_SUPPLEMENT': '请求补件',
};
String phase3Label(Object? state) =>
    const {
      'READY': '基础资产已归档',
      'RESTRICTED': '资料受限',
      'IN_REVIEW': '待独立审核',
      'NEEDS_MATERIAL': '待补件',
      'APPROVED': '已通过',
      'REJECTED': '未通过',
      'WAITING_SERVICE': '等待服务条件',
      'IN_PROGRESS': '生成处理中',
      'REVIEW': '审核中',
      'DELIVERED': '整组已交付',
      'FAILED': '处理失败',
      'QUEUED': '已排队',
      'SUBMITTING': '正在提交',
      'UNKNOWN': '结果待核对',
      'AUDIT_PENDING': '待审核',
      'INITIALIZING': '正在建立上传任务',
      'UPLOADING': '传输中',
      'VERIFYING': '服务端校验中',
      'COMPLETE': '文件完整性已核实',
      'CANCELLED': '已取消',
      'NOT_CONFIGURED': '服务未配置',
      'WAITING_APPROVAL': '待启用批准',
      'APPROVED_NOT_VERIFIED': '待服务验证',
      'VERIFIED': '服务已验证',
    }[state] ??
    '状态待核对';

String phase3Key() {
  final random = Random.secure();
  return 'app-${List.generate(24, (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0')).join()}';
}

String phase3Id(Object? value) {
  if (value is! String ||
      !RegExp(r'^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$')
          .hasMatch(value)) {
    throw const AccountError(400, 'INVALID_ID');
  }
  return value;
}

Map<String, dynamic> phase3Map(Object? value) {
  if (value is! Map<String, dynamic>) {
    throw const AccountError(200, 'INVALID_RESPONSE', uncertain: true);
  }
  return value;
}

int phase3Version(Map<String, dynamic> record) {
  final version = record['object_version'];
  if (version is! int || version < 1) {
    throw const AccountError(200, 'INVALID_RESPONSE', uncertain: true);
  }
  return version;
}

class Phase3Command {
  Phase3Command(this.path, this.method, this.body, {this.version, String? key})
      : key = key ?? phase3Key();
  final String path, method, key;
  final Map<String, dynamic> body;
  final int? version;
}

class Phase3Api {
  Phase3Api(this.session)
      : epoch = session.epoch,
        party = session.partyId,
        account = session.account?['id'] as String?;
  final AccountSession session;
  final int epoch;
  final String? party, account;
  String get transferEndpoint => session.api.transferEndpoint;
  bool get current =>
      session.isLoggedIn &&
      session.epoch == epoch &&
      session.partyId == party &&
      session.account?['id'] == account;

  void check() {
    if (!current || party == null) {
      throw const AccountError(0, 'CONTEXT_CHANGED');
    }
  }

  static String artist(String person, String avatar) =>
      '/api/v1/artists/people/${phase3Id(person)}/avatars/${phase3Id(avatar)}';
  static String project(String project) =>
      '/api/v1/production/projects/${phase3Id(project)}/handover';
  static const transfers = '/api/v1/media/transfers';

  Future<Map<String, dynamic>> read(String path,
      {String? cursor, CancelToken? cancelToken}) async {
    check();
    final result = await session.read(path,
        actingParty: party,
        cancelToken: cancelToken,
        query: cursor == null ? null : {'cursor': phase3Id(cursor)});
    check();
    return result;
  }

  Future<Map<String, dynamic>> write(Phase3Command command,
      {CancelToken? cancelToken}) async {
    check();
    final result = await session.write(command.method, command.path,
        actingParty: party,
        body: command.body,
        version: command.version,
        operationKey: command.key,
        cancelToken: cancelToken);
    check();
    return result;
  }

  Future<({Uint8List bytes, String mediaType})> materialBytes(
      String projectId, String asset) async {
    check();
    var mediaType = '';
    final bytes = await session.readBytes(
        '${Phase3Api.project(projectId)}/materials/${phase3Id(asset)}/content',
        actingParty: party,
        onMediaType: (type) => mediaType = type);
    check();
    return (bytes: bytes, mediaType: mediaType);
  }
}
