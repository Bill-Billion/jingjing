import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import '../account/account_api.dart';
import '../trade/trade_widgets.dart';
import 'phase3_api.dart';
import 'phase3_platform.dart';
import 'phase3_transfer.dart';

class Phase3TransferForm extends StatefulWidget {
  const Phase3TransferForm({
    super.key,
    required this.api,
    required this.target,
    required this.purpose,
    required this.onFile,
    this.enabled = true,
  });
  final Phase3Api api;
  final String target, purpose;
  final void Function(String id) onFile;
  final bool enabled;
  @override
  State<Phase3TransferForm> createState() => _Phase3TransferFormState();
}

class _Phase3TransferFormState extends State<Phase3TransferForm> {
  Phase3Transfer? task;
  CancelToken? token;
  bool hashing = true, busy = false;
  int progress = 0;
  String? error;
  bool get terminal =>
      ['COMPLETE', 'FAILED', 'CANCELLED'].contains(task?.status) &&
      task?.state?['reason_code'] != 'TRANSFER_ABORT_PENDING';

  @override
  void initState() {
    super.initState();
    widget.api.session.addListener(checkScope);
  }

  @override
  void didUpdateWidget(Phase3TransferForm old) {
    super.didUpdateWidget(old);
    final scopeChanged = old.api.session != widget.api.session ||
        old.api.epoch != widget.api.epoch ||
        old.api.account != widget.api.account ||
        old.api.party != widget.api.party ||
        old.target != widget.target ||
        old.purpose != widget.purpose;
    if (old.api.session != widget.api.session) {
      old.api.session.removeListener(checkScope);
      widget.api.session.addListener(checkScope);
    }
    if (scopeChanged || !widget.enabled) token?.cancel();
    if (scopeChanged) reset();
  }

  void reset() {
    task = null;
    token = null;
    error = null;
    progress = 0;
    busy = false;
  }

  void checkScope() {
    if (widget.api.current) return;
    token?.cancel();
    if (mounted) {
      setState(reset);
    }
  }

  @override
  void dispose() {
    widget.api.session.removeListener(checkScope);
    token?.cancel();
    super.dispose();
  }

  Future<void> choose() async {
    final api = widget.api, target = widget.target, purpose = widget.purpose;
    final selectionToken = CancelToken();
    token = selectionToken;
    setState(() {
      busy = true;
      error = null;
      task = null;
      progress = 0;
      hashing = true;
    });
    try {
      final selection =
          await pickPhase3File(phase3Policies[purpose]!.types.keys.toList());
      if (!mounted ||
          !api.current ||
          selectionToken.isCancelled ||
          selection == null) return;
      setState(() => task = Phase3Transfer(api, purpose, target, selection));
    } catch (_) {
      if (mounted && api.current && token == selectionToken) {
        setState(() => error = '请选择此用途支持且大小符合要求的非空文件。');
      }
    } finally {
      if (mounted && token == selectionToken)
        setState(() {
          busy = false;
          token = null;
        });
    }
  }

  Future<void> run({bool cancel = false}) async {
    final current = task;
    if (current == null || busy || !widget.api.current) return;
    final operation = CancelToken();
    token = operation;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await current.run(operation, (sent, digest) {
        if (mounted &&
            token == operation &&
            current.api.current &&
            !operation.isCancelled) {
          setState(() {
            progress = sent;
            hashing = digest;
          });
        }
      }, cancel: cancel);
      if (!mounted ||
          token != operation ||
          !current.api.current ||
          operation.isCancelled) return;
      final file = current.state?['file'];
      if (current.status == 'COMPLETE' &&
          file is Map &&
          file['integrity'] == 'VERIFIED') {
        widget.onFile(phase3Id(file['record_id']));
      }
    } on AccountError catch (failure) {
      if (!mounted || token != operation || !current.api.current) return;
      setState(() {
        if (operation.isCancelled) {
          error = '本次传输已暂停，继续时将核对已收到的分片。';
          return;
        }
        if ([401, 403, 404].contains(failure.status)) task = null;
        error = '${failure.code} · 请核对当前权限、文件与原上传状态。';
      });
    } catch (_) {
      if (mounted && token == operation && current.api.current) {
        setState(() => error = operation.isCancelled
            ? '本次传输已暂停，继续时将核对已收到的分片。'
            : '文件传输未确认，请恢复原上传。');
      }
    } finally {
      if (mounted && token == operation)
        setState(() {
          busy = false;
          token = null;
        });
    }
  }

  @override
  Widget build(BuildContext context) {
    final current = task;
    final policy = phase3Policies[widget.purpose]!;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(
          '${policy.types.keys.join(' / ')} · 上限 ${policy.limit} 字节。离开后可重新选择同一原文件，核对服务端进度。'),
      tradeButton('选择私有文件', !widget.enabled || busy ? null : choose,
          outline: true),
      if (current != null) ...[
        Text(current.file.name),
        if (progress > 0) ...[
          LinearProgressIndicator(value: progress / current.file.size),
          Text(
              '${hashing ? '读取并校验摘要' : '已传输，待校验'} · $progress / ${current.file.size} 字节'),
        ],
        if (current.status != null) Text(phase3Label(current.status)),
        if (current.state?['reason_code'] != null)
          Text('${current.state!['reason_code']}'),
        if (current.state?['file']?['moderation'] == 'PENDING')
          const Text('完整性已核实，内容审核待处理。'),
        tradeButton(
            '核对并上传所选文件', !widget.enabled || terminal || busy ? null : run),
        if (busy)
          tradeButton('暂停本次传输', token == null ? null : () => token?.cancel(),
              outline: true)
        else if (current.cancellable)
          tradeButton(
              '取消服务端上传任务', widget.enabled ? () => run(cancel: true) : null,
              outline: true),
      ],
      if (error != null)
        Text(error!,
            style: TextStyle(color: Theme.of(context).colorScheme.error)),
    ]);
  }
}
