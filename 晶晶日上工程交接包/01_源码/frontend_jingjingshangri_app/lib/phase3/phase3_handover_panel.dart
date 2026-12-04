import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../account/account_api.dart';
import '../account/account_session.dart';
import '../account/app_visual.dart';
import '../production/private_video.dart';
import '../production/production_models.dart';
import '../trade/trade_widgets.dart';
import 'phase3_api.dart';
import 'phase3_transfer_widget.dart';

class Phase3HandoverPanel extends StatefulWidget {
  const Phase3HandoverPanel(
      {super.key, required this.session, required this.project});
  final AccountSession session;
  final ProductionRecord project;
  @override
  State<Phase3HandoverPanel> createState() => _Phase3HandoverPanelState();
}

class _Phase3HandoverPanelState extends State<Phase3HandoverPanel> {
  late final api = Phase3Api(widget.session);
  late final path = Phase3Api.project(widget.project.id);
  final note = TextEditingController();
  final selected = <String>{};
  Map<String, dynamic>? record;
  Uint8List? photo;
  PrivateVideo? audio;
  String? mediaAsset;
  bool get materialReader {
    if (widget.project.status == 'ACCEPTED') return false;
    final allowed = record?['allowed_actions'] as List?;
    return switch (record?['mode']) {
      'DIRECT' => isAssignee && allowed?.contains('RECEIVED') == true,
      'OPERATOR_ASSISTED' => widget.project.data['merchant_party_id'] == api.party &&
          widget.session.isOwner && allowed?.contains('ASSISTED_DISPATCH') == true,
      _ => false,
    };
  }
  void clearMedia() {
    audio?.dispose();
    if (photo case final bytes?) MemoryImage(bytes).evict();
    audio = null;
    photo = null;
    mediaAsset = null;
  }

  Phase3Command? pending;
  String? error, action;
  bool busy = false, loaded = false, showUpload = false;
  bool get isAssignee =>
      widget.project.data['producer_party_id'] == api.party &&
      widget.project.data['assignee_account_id'] ==
          widget.session.account?['id'];

  @override
  void initState() {
    super.initState();
    widget.session.addListener(scopeChanged);
    read();
  }

  @override
  void didUpdateWidget(Phase3HandoverPanel old) {
    super.didUpdateWidget(old);
    if (!materialReader || old.project.version != widget.project.version) {
      clearMedia();
    }
    if (old.project.version != widget.project.version) {
      clear();
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && !busy) read();
      });
    }
  }

  void scopeChanged() {
    if (!api.current && mounted) setState(clear);
  }

  void clear() {
    clearMedia();
    record = null;
    pending = null;
    error = null;
    action = null;
    loaded = showUpload = false;
    selected.clear();
    note.clear();
  }

  @override
  void dispose() {
    widget.session.removeListener(scopeChanged);
    clearMedia();
    note.dispose();
    super.dispose();
  }

  Future<void> run(Future<Map<String, dynamic>> Function() work) async {
    if (busy || !api.current) return;
    setState(() {
      busy = true;
      error = null;
      clearMedia();
    });
    final version = widget.project.version;
    try {
      final result = await work();
      if (!mounted || !api.current || version != widget.project.version) return;
      if (result.isNotEmpty && result['project_id'] != widget.project.id) {
        throw const AccountError(200, 'INVALID_RESPONSE', uncertain: true);
      }
      setState(() {
        pending = null;
        clearMedia();
        loaded = true;
        record = result.isEmpty ? null : result;
        selected.clear();
        note.clear();
        action = null;
      });
    } on AccountError catch (e) {
      if (!mounted || !api.current) return;
      setState(() {
        if ([401, 403, 404, 412, 428].contains(e.status)) clear();
        if (!e.uncertain) pending = null;
        error = [412, 428].contains(e.status)
            ? '交接版本有变化。请重新核对项目与实际收讫。'
            : '项目交接暂未核实（${e.code}）。';
      });
    } finally {
      if (mounted) {
        setState(() => busy = false);
        if (api.current && version != widget.project.version) read();
      }
    }
  }

  Future<void> read() => run(() => api.read(path));

  void send({bool recover = false}) {
    final current = record;
    if (!recover) {
      if (current == null ||
          action == null ||
          note.text.trim().isEmpty ||
          (action != 'REQUEST_SUPPLEMENT' && selected.isEmpty)) {
        return;
      }
      pending = Phase3Command(
          '$path/events',
          'POST',
          {
            'action': action,
            'asset_ids': selected.toList(),
            'note': note.text.trim(),
          },
          version: phase3Version(current));
    }
    if (pending != null) run(() => api.write(pending!));
  }

  Future<void> readMaterial(Map<String, dynamic> file,
      {required bool save}) async {
    if (busy || !api.current || !materialReader) return;
    setState(() {
      busy = true;
      error = null;
      clearMedia();
    });
    final version = widget.project.version;
    try {
      final handover = record;
      bool current() =>
          mounted &&
          api.current &&
          materialReader &&
          version == widget.project.version &&
          identical(handover, record);
      final id = phase3Id(file['asset_id']);
      final result =
          await api.materialBytes(widget.project.id, id, visible: current);
      if (!current()) return;
      final digest = file['content_sha256'];
      if (digest is! String ||
          sha256.convert(result.bytes).toString() != digest) {
        throw const FormatException('素材完整性校验失败，请重新读取交接记录。');
      }
      final type = result.mediaType;
      if (save) {
        final extension = const {
              'image/jpeg': 'jpg',
              'image/png': 'png',
              'image/webp': 'webp',
              'image/heic': 'heic',
              'image/heif': 'heif',
              'audio/mpeg': 'mp3',
              'audio/wav': 'wav',
              'audio/mp4': 'm4a',
              'audio/x-m4a': 'm4a',
              'video/mp4': 'mp4',
              'application/pdf': 'pdf',
              'text/plain': 'txt',
            }[type] ??
            'bin';
        await FilePicker.saveFile(
            fileName: '$id.$extension', bytes: result.bytes);
      } else if (const ['image/jpeg', 'image/png', 'image/webp']
          .contains(type)) {
        setState(() {
          photo = result.bytes;
          mediaAsset = id;
        });
      } else if (type.startsWith('audio/')) {
        final player = await PrivateVideo.create(result.bytes, mediaType: type);
        if (!current()) {
          await player.dispose();
          return;
        }
        audio = player;
        await player.controller.initialize();
        if (!current() || player != audio) return;
        await player.controller.play();
        if (current() && player == audio) {
          setState(() => mediaAsset = id);
        }
      } else {
        setState(() => error = '此格式请重新核权保存后查看。');
      }
    } catch (_) {
      if (mounted && api.current) {
        setState(() {
          clearMedia();
          error = '无法读取本项项目材料，请重新核对当前权限与项目状态。';
        });
      }
    } finally {
      if (mounted) {
        setState(() => busy = false);
        if (api.current && version != widget.project.version) read();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!api.current) return const SizedBox.shrink();
    final row = record;
    final actions = (row?['allowed_actions'] as List? ?? [])
        .whereType<String>()
        .where(handoverLabels.containsKey)
        .toList();
    final files = (row?['materials'] as List? ?? []).map(phase3Map);
    final events = (row?['events'] as List? ?? []).map(phase3Map);
    final locked = busy || pending != null;
    return tradeSection('项目素材交接与补件', [
      if (busy) const LinearProgressIndicator(),
      if (error != null) appNotice(error!),
      if (row != null) ...[
        Text(
            '${row['mode'] == 'DIRECT' ? '制作方直接办理' : '运营辅助办理'} · 第 ${row['object_version']} 版'),
        if (row['external_team_label'] != null)
          Text('${row['external_team_label']}'),
        for (final file in files) ...[
          CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              title: Text('${file['title']}'),
              value: selected.contains(file['asset_id']),
              onChanged: locked || actions.isEmpty
                  ? null
                  : (checked) => setState(() {
                        if (checked == true) {
                          selected.add(file['asset_id']);
                        } else {
                          selected.remove(file['asset_id']);
                        }
                      })),
          if (materialReader)
            Wrap(spacing: 6, children: [
              TextButton(
                  onPressed:
                      locked ? null : () => readMaterial(file, save: false),
                  child: const Text('受控预览')),
              TextButton(
                  onPressed:
                      locked ? null : () => readMaterial(file, save: true),
                  child: const Text('重新核权并保存')),
              if (mediaAsset == file['asset_id'])
                TextButton(
                    onPressed: () => setState(clearMedia),
                    child: const Text('关闭预览')),
            ]),
          if (mediaAsset == file['asset_id'] && photo != null)
            Image.memory(photo!,
                height: 180, fit: BoxFit.contain, semanticLabel: file['title']),
        ],
        for (final event in events) ...[
          tradeFact(handoverLabels[event['action']] ?? '交接记录',
              tradeDate(event['recorded_at'])),
          Text('${event['note']}'),
        ],
        if (actions.isNotEmpty) ...[
          DropdownButtonFormField<String>(
            key: ValueKey(row['object_version']),
            initialValue: action,
            decoration: const InputDecoration(labelText: '实际办理动作'),
            items: [
              for (final key in actions)
                DropdownMenuItem(value: key, child: Text(handoverLabels[key]!))
            ],
            onChanged:
                locked ? null : (value) => setState(() => action = value),
          ),
          TextField(
              controller: note,
              maxLines: 3,
              maxLength: 2000,
              enabled: !locked,
              decoration: const InputDecoration(labelText: '实际收讫依据或补件说明'),
              onChanged: (_) => setState(() {})),
          tradeButton(
              '保存本次实际记录',
              locked ||
                      action == null ||
                      note.text.trim().isEmpty ||
                      action != 'REQUEST_SUPPLEMENT' && selected.isEmpty
                  ? null
                  : () => send()),
        ],
      ] else if (loaded)
        const Text('当前身份没有交接记录。还能查看原项目进度与版本。'),
      if (pending != null)
        tradeButton('恢复原交接记录与版本', busy ? null : () => send(recover: true),
            outline: true),
      tradeButton('重新核对交接记录', locked ? null : read, outline: true),
      if (isAssignee &&
          ['READY', 'IN_PROGRESS'].contains(widget.project.status)) ...[
        tradeButton(showUpload ? '收起分片上传' : '上传私有制作文件',
            locked ? null : () => setState(() => showUpload = !showUpload),
            outline: true),
        if (showUpload)
          for (final entry in {
            'PROJECT_PREVIEW': '过程稿或预览',
            'PROJECT_FINAL': '正式成片',
            'PROJECT_DOCUMENT': '项目文档'
          }.entries)
            ExpansionTile(
                title: Text(entry.value),
                maintainState: true,
                children: [
                  Phase3TransferForm(
                      key: ValueKey(entry.key),
                      api: api,
                      target: widget.project.id,
                      purpose: entry.key,
                      onFile: (_) {
                        if (mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                              const SnackBar(
                                  content: Text('私有文件已登记。请在原制作工作台办理后续审核与版本。')));
                        }
                      }),
                ]),
      ],
    ]);
  }
}
