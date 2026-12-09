import 'package:flutter/material.dart';
import '../account/account_api.dart';
import '../account/account_session.dart';
import '../account/app_visual.dart';
import '../trade/trade_widgets.dart';
import 'audition_location.dart';
import 'auditions_models.dart';

const auditionDistanceConsent = {
  'purpose': 'PUBLIC_AUDITION_DISTANCE',
  'notice_version': 'audition-distance-v1',
  'accepted': true,
};

bool auditionOfferHasFutureSlot(AuditionRecord offer, DateTime now) {
  final slots = offer.data['offer']?['slots'];
  return slots is List &&
      slots.any((row) =>
          row is Map &&
          (DateTime.tryParse('${row['ends_at']}')?.isAfter(now) ?? false));
}

class AuditionDistanceOffer extends StatefulWidget {
  const AuditionDistanceOffer(
      {super.key, required this.session, required this.offer});
  final AccountSession session;
  final AuditionRecord offer;
  @override
  State<AuditionDistanceOffer> createState() => _AuditionDistanceOfferState();
}

class _AuditionDistanceOfferState extends State<AuditionDistanceOffer> {
  late final int epoch = widget.session.epoch;
  late final String? party = widget.session.partyId;
  String get path =>
      '/api/v1/auditions/offers/${widget.offer.id}/distance-location';
  bool get current =>
      mounted &&
      widget.session.epoch == epoch &&
      widget.session.partyId == party;
  bool busy = false;
  String? error;
  Map<String, dynamic>? record;

  bool get eligible =>
      widget.offer.status == 'PUBLISHED' &&
      widget.offer.data['offer']['mode'] == 'OFFLINE' &&
      widget.offer.data['offer']['public_booking'] == true;
  bool get hasSlot => auditionOfferHasFutureSlot(widget.offer, DateTime.now());
  Map<String, dynamic>? get pending =>
      widget.session.pending('POST', path, actingParty: party);

  @override
  void initState() {
    super.initState();
    refresh();
  }

  @override
  void dispose() {
    if (busy && AuditionLocation.supported) AuditionLocation.cancel();
    super.dispose();
  }

  void validate(Map<String, dynamic> data, {bool hasGrid = false}) {
    if (data['offer_id'] != widget.offer.id ||
        data['object_version'] is! int ||
        (data['object_version'] as int) < 0 ||
        data['enabled'] is! bool ||
        data['notice_version'] != 'audition-distance-v1' ||
        hasGrid &&
            (data['enabled'] == true
                ? data['grid'] is! Map ||
                    AuditionGrid.fromPlatform(
                            Map<Object?, Object?>.from(data['grid'])) ==
                        null
                : data['grid'] != null)) {
      throw const AccountError(200, 'INVALID_RESPONSE', uncertain: true);
    }
  }

  Future<void> read() async {
    final answer = await widget.session.read(path, actingParty: party);
    validate(answer, hasGrid: true);
    if (current) setState(() => record = Map.of(answer)..remove('grid'));
  }

  Future<void> refresh() => operate(read);

  Future<void> operate(Future<void> Function() work) async {
    if (busy || !current || party == null) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await work();
    } on AccountError catch (e) {
      if (!current) return;
      if ([412, 428].contains(e.status)) {
        setState(() {
          record = null;
          error = '地点声明版本已变化，请重新读取并确认。';
        });
      } else {
        setState(() {
          if ([403, 404].contains(e.status)) record = null;
          error = e.uncertain
              ? '提交结果待核对，请读取或恢复原请求。'
              : '当前无法办理此地点声明（${e.code}）。按城市浏览和预约仍可使用。';
        });
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> write(Map<String, dynamic> body, int version) async {
    final data = await widget.session.write('POST', path,
        actingParty: party, body: body, version: version, validate: validate);
    if (current) setState(() => record = data);
  }

  Future<void> change(bool enabled) => operate(() async {
        final captured = record;
        if (captured == null ||
            pending != null ||
            enabled && (!eligible || !hasSlot)) return;
        final consent =
            await tradeConfirm(context, enabled ? '自愿声明近似服务地点' : '撤回近似服务地点', [
          Text(enabled
              ? '仅当你正在已公开的正规试镜服务点时继续。请勿在家中或临时所在位置操作。设备坐标会在端上粗化，仅提交用于公开附近试镜计算的约 0.01 度格点。'
              : '清除本方案已声明的格点，停止用于附近排序。公开城市、方案和原预约继续按原规则办理。'),
        ]);
        if (!consent || !current) return;
        if (!enabled) {
          await write({'enabled': false}, captured['object_version']);
          return;
        }
        final grid = await AuditionLocation.acquire();
        if (!current) return;
        if (grid == null) {
          setState(() => error = '未取得可用的粗略位置。当前按城市办理的服务继续可用。');
          return;
        }
        await write({
          'enabled': true,
          'grid': grid.toJson(),
          'consent': auditionDistanceConsent
        }, captured['object_version']);
      });

  @override
  Widget build(BuildContext context) {
    if (!current) return const SizedBox.shrink();
    final saved = record, unresolved = pending;
    final enabled = saved?['enabled'] == true;
    return tradeSection('自愿加入附近试镜', [
      const Text('只影响按距离查找。公开城市、预约和价格按原方案办理。'),
      if (busy) const LinearProgressIndicator(),
      if (saved != null)
        Text(enabled
            ? eligible && hasSlot
                ? '已声明近似服务点 · 待当前查询重新核验'
                : '已有声明 · 本方案暂无当前可用于附近查询的公开线下时段'
            : saved['object_version'] == 0
                ? '未声明近似服务点'
                : '已撤回近似服务点'),
      if (error != null) appNotice(error!),
      if (unresolved != null)
        tradeButton(
            '恢复原声明请求',
            busy
                ? null
                : () => operate(() => write(
                    Map<String, dynamic>.from(unresolved['body']),
                    unresolved['version'])),
            outline: true),
      if (unresolved == null && saved != null) ...[
        if (eligible && hasSlot && AuditionLocation.supported)
          tradeButton(enabled ? '在正规服务点更新声明' : '在正规服务点自愿声明',
              busy ? null : () => change(true)),
        if (enabled)
          tradeButton('撤回近似服务点', busy ? null : () => change(false),
              outline: true),
        if (!AuditionLocation.supported && eligible)
          const Text('此设备无法采集粗略位置，仍可按原服务城市办理。'),
      ],
      tradeButton('重新读取地点声明', busy ? null : refresh, outline: true),
    ]);
  }
}
