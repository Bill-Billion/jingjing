import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import '../account/account_api.dart';
import '../account/account_theme.dart';
import '../account/app_visual.dart';
import '../phase3/phase3_platform.dart';
import '../phase3/portrait_jpeg.dart';
import '../supply/supply_files.dart' show supplyPickedBytes;
import '../supply/supply_widgets.dart' show shortSupplyId;
import 'artists_api.dart';
import 'artists_models.dart';

class ArtistFiles extends StatefulWidget {
  const ArtistFiles(
      {super.key,
      required this.api,
      required this.person,
      required this.purpose,
      required this.ids,
      this.onChanged,
      this.onBusy,
      this.enabled = true,
      this.controlsBusy = false,
      this.allowedMediaTypes,
      this.portraitSlot,
      this.maxFiles = 30});
  final ArtistsApi api;
  final ArtistPerson person;
  final String purpose;
  final List<String> ids;
  final ValueChanged<List<String>>? onChanged;
  final ValueChanged<bool>? onBusy;
  final bool enabled;
  // A sibling control can be locked while the current picker is still valid.
  final bool controlsBusy;
  final List<String>? allowedMediaTypes;
  final int maxFiles;
  final String? portraitSlot;
  @override
  State<ArtistFiles> createState() => _ArtistFilesState();
}

// The existing upload endpoint has one ambiguous command per person. Keep its
// original form destination in memory so a retry cannot attach to another slot.
final _portraitUploadSlots = Expando<Map<String, String>>();
final _artistUploads = Expando<Set<String>>();

class _ArtistFilesState extends State<ArtistFiles> {
  final metadata = <String, Map<String, dynamic>>{};
  bool busy = false;
  String? notice;
  int ticket = 0;
  String get path => '${widget.api.personPath(widget.person.id)}/assets';
  Map<String, dynamic>? get pendingUpload {
    try {
      return widget.api.pending(path);
    } on AccountError {
      return null;
    }
  }

  Map<String, String> get uploadSlots =>
      _portraitUploadSlots[widget.api.session] ??= {};
  String get uploadScope =>
      '${widget.api.session.epoch}:${widget.api.session.partyId}:$path';

  int? epoch;
  void scopeChanged() {
    if (epoch == widget.api.session.epoch &&
        !widget.api.session.artistsAccessDenied) return;
    epoch = widget.api.session.epoch;
    ++ticket;
    setState(() {
      metadata.clear();
      notice = null;
    });
  }

  @override
  void initState() {
    super.initState();
    epoch = widget.api.session.epoch;
    widget.api.session.addListener(scopeChanged);
    read();
  }

  @override
  void didUpdateWidget(ArtistFiles old) {
    super.didUpdateWidget(old);
    if (old.api.session != widget.api.session) {
      old.api.session.removeListener(scopeChanged);
      widget.api.session.addListener(scopeChanged);
      epoch = widget.api.session.epoch;
    }
    if (old.api.session != widget.api.session ||
        old.person.id != widget.person.id ||
        !listEquals(old.ids, widget.ids)) {
      if (old.api.session != widget.api.session ||
          old.person.id != widget.person.id) metadata.clear();
      read();
    }
  }

  @override
  void dispose() {
    widget.api.session.removeListener(scopeChanged);
    super.dispose();
  }

  Future<void> read() async {
    final t = ++ticket;
    metadata.removeWhere((id, _) => !widget.ids.contains(id));
    try {
      for (final id in widget.ids) {
        final m = await widget.api.asset(id, widget.person,
            purpose: widget.onChanged == null ? null : widget.purpose);
        if (!mounted || t != ticket) return;
        setState(() => metadata[id] = m);
      }
    } on AccountError catch (e) {
      if (mounted && t == ticket) {
        setState(() {
          metadata.clear();
          notice = artistError(e);
        });
      }
    }
  }

  Future<void> upload() async {
    if (busy || widget.controlsBusy || !widget.enabled) return;
    final api = widget.api, person = widget.person, purpose = widget.purpose;
    final epoch = api.session.epoch, slot = widget.portraitSlot;
    final scope = uploadScope, slots = uploadSlots;
    final active = _artistUploads[api.session] ??= {};
    if (!active.add(scope)) {
      setState(() => notice = '本档案已有一份材料正在上传，请等待本次回执。');
      return;
    }
    bool current() =>
        mounted &&
        widget.enabled &&
        widget.api.session == api.session &&
        api.session.epoch == epoch &&
        !api.session.artistsAccessDenied &&
        widget.person.id == person.id &&
        widget.purpose == purpose &&
        widget.portraitSlot == slot;
    setState(() {
      busy = true;
      notice = null;
    });
    widget.onBusy?.call(true);
    try {
      final party = api.owner();
      final pending = pendingUpload;
      Uint8List bytes;
      String media;
      if (pending != null) {
        if (pending['query']['purpose'] != purpose) {
          throw const AccountError(409, 'PENDING_OPERATION_CHANGED');
        }
        if (slots[scope] != slot) {
          throw const AccountError(409, 'PORTRAIT_PENDING_OTHER_FIELD');
        }
        bytes = pending['bytes'];
        media = pending['query']['media_type'];
      } else {
        FocusManager.instance.primaryFocus?.unfocus();
        await WidgetsBinding.instance.endOfFrame;
        api.check(epoch, party);
        if (!current()) return;
        if (slot != null) {
          final file = await pickPhase3File(portraitExtensions);
          if (file == null || !current()) return;
          bytes = await normalizePortraitJpeg(file);
          media = 'image/jpeg';
        } else {
          final files = await FilePicker.pickFiles(
              type: FileType.custom,
              allowedExtensions: artistMedia.entries
                  .where((item) =>
                      widget.allowedMediaTypes?.contains(item.value) ?? true)
                  .map((item) => item.key)
                  .toList(),
              allowMultiple: false,
              withReadStream: true,
              withData: false);
          if (files == null || !current()) return;
          final file = files.files.single;
          media = artistMedia[file.extension?.toLowerCase()] ?? '';
          if (media.isEmpty) {
            throw const AccountError(400, 'FILE_TYPE_UNSUPPORTED');
          }
          bytes = await supplyPickedBytes(file);
        }
        api.check(epoch, party);
      }
      if (widget.allowedMediaTypes != null &&
          !widget.allowedMediaTypes!.contains(media)) {
        throw const AccountError(400, 'HALO_MATERIAL_MEDIA_TYPE_INVALID');
      }
      if (!current()) return;
      api.check(epoch, party);
      final latest = pendingUpload;
      if (pending == null && latest != null) {
        throw const AccountError(409, 'PENDING_OPERATION_CHANGED');
      }
      if (slot != null) slots[scope] = slot;
      final asset = await api.upload(person, bytes, purpose, media);
      api.check(epoch, party);
      if (!current()) return;
      setState(() {
        metadata[asset['id']] = asset;
        notice =
            slot == null ? '私有材料已上传，尚未作出用途同意或提交审核。' : '已上传私有 JPEG 参考，原文件仍在设备上。';
      });
      widget.onChanged?.call({...widget.ids, asset['id'] as String}.toList());
    } on AccountError catch (e) {
      if (current()) {
        setState(() => notice =
            portraitUploadError(e.code) ?? artistError(e, writing: true));
      }
    } catch (_) {
      if (current()) setState(() => notice = '文件选择或上传未完成，请检查后重试。');
    } finally {
      active.remove(scope);
      if (slots[scope] == slot &&
          (api.session.epoch != epoch || pendingUpload == null)) {
        slots.remove(scope);
      }
      if (mounted) {
        setState(() => busy = false);
        widget.onBusy?.call(false);
      }
    }
  }

  Future<void> download(String id) async {
    setState(() {
      busy = true;
      notice = null;
    });
    widget.onBusy?.call(true);
    final epoch = widget.api.session.epoch, party = widget.api.owner();
    try {
      final bytes = await widget.api.download(widget.person, id);
      widget.api.check(epoch, party);
      if (!mounted) return;
      final ext = artistPrivateMedia.entries
              .where((e) => e.value == metadata[id]?['media_type'])
              .map((e) => e.key)
              .firstOrNull ??
          'bin';
      final saved =
          await FilePicker.saveFile(fileName: '$id.$ext', bytes: bytes);
      widget.api.check(epoch, party);
      if (mounted) {
        setState(() => notice = kIsWeb
            ? '文件已交给浏览器保存。'
            : saved == null
                ? '已取消保存。'
                : '文件已保存。');
      }
    } on AccountError catch (e) {
      if (mounted) {
        setState(() {
          metadata.clear();
          notice = artistError(e);
        });
      }
    } catch (_) {
      if (mounted) setState(() => notice = '文件保存未完成，请重新读取后再试。');
    } finally {
      if (mounted) {
        setState(() => busy = false);
        widget.onBusy?.call(false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final pending = pendingUpload,
        blocked = [
          'ASSET_UPLOAD_RECONCILIATION_REQUIRED',
          'UPLOAD_RECONCILIATION_REQUIRED'
        ].contains(pending?['code']);
    final pendingHere =
        pending != null && uploadSlots[uploadScope] == widget.portraitSlot;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final id in widget.ids)
        Container(
            padding: const EdgeInsets.symmetric(vertical: 10),
            decoration: const BoxDecoration(
                border: Border(bottom: BorderSide(color: AccountTheme.border))),
            child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text('材料 ${shortSupplyId(id)}',
                      style: const TextStyle(
                          fontSize: 13, fontWeight: FontWeight.w600)),
                  if (metadata[id] != null)
                    Text(
                        '${metadata[id]!['media_type']} · ${metadata[id]!['byte_size']} 字节 · 本人私有',
                        style: const TextStyle(
                            fontSize: 12, color: AccountTheme.muted)),
                  Wrap(spacing: 8, children: [
                    TextButton(
                        onPressed:
                            busy || widget.controlsBusy || metadata[id] == null
                            ? null
                            : () => download(id),
                        child: const Text('下载并核对材料')),
                    if (widget.onChanged != null)
                      TextButton(
                          onPressed: busy ||
                                  widget.controlsBusy ||
                                  !widget.enabled ||
                                  pending != null
                              ? null
                              : () => widget.onChanged!(
                                  widget.ids.where((x) => x != id).toList()),
                          child: const Text('移除此处引用'))
                  ]),
                ])),
      if (widget.onChanged != null) ...[
        if (pending != null)
          appNotice(!pendingHere
              ? '另一处材料上传结果待核对，请回到原上传位置。'
              : blocked
                  ? '存储结果需平台核对，继续上传已暂停。'
                  : '有一份上传结果待核对，请恢复同一份文件。'),
        DashedUpload(
            child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
              OutlinedButton.icon(
                  key: ValueKey('artist-upload-${widget.purpose}'),
                  onPressed: busy ||
                          widget.controlsBusy ||
                          !widget.enabled ||
                          pending == null &&
                              widget.ids.length >= widget.maxFiles ||
                          blocked ||
                          pending != null &&
                              (!pendingHere ||
                                  pending['query']['purpose'] != widget.purpose)
                      ? null
                      : upload,
                  icon: const Icon(Icons.upload_file_outlined, size: 18),
                  label: Text(busy
                      ? '正在处理文件…'
                      : pending != null
                          ? '恢复原文件并核对'
                          : widget.portraitSlot == null
                              ? '选择并上传私有材料'
                              : '选图并生成私有 JPEG 参考')),
              const SizedBox(height: 8),
              Text(
                  widget.portraitSlot != null
                      ? 'JPEG、PNG、WebP、HEIC/HEIF 原图不超过 20 MiB。能解码的照片在本机转为 JPEG 副本。'
                      : widget.allowedMediaTypes == null
                          ? 'JPG、PNG、MP4、MP3、WAV、PDF、TXT · 每份不超过8 MiB。上传不等于允许公开或重新生成。'
                          : '仅本分类指定图片或模卡格式，每份不超过8 MiB。本人私有，不公开。',
                  style: const TextStyle(
                      fontSize: 12, height: 1.6, color: AccountTheme.muted)),
            ])),
      ],
      if (notice != null) appNotice(notice!),
    ]);
  }
}
