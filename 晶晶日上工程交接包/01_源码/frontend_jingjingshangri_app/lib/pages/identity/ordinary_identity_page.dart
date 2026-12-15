import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../account/account_api.dart';
import '../../account/account_session.dart';

class OrdinaryIdentityPage extends StatelessWidget {
  const OrdinaryIdentityPage({super.key});

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AccountSession>();
    return Scaffold(
      appBar: AppBar(title: const Text('账户实名认证')),
      body: session.isLoggedIn
          ? _IdentityForm(key: ValueKey(session.loginEpoch), session: session)
          : Center(
              child: FilledButton(
                onPressed: () => Navigator.pushNamed(context, '/account'),
                child: const Text('登录账号'),
              ),
            ),
    );
  }
}

class _IdentityForm extends StatefulWidget {
  const _IdentityForm({super.key, required this.session});
  final AccountSession session;

  @override
  State<_IdentityForm> createState() => _IdentityFormState();
}

class _IdentityFormState extends State<_IdentityForm> {
  static const consentVersion = 'PM04_TWO_FACTOR_TRIAL_20261208';
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _id = TextEditingController();
  Map<String, dynamic>? _state;
  String? _error;
  bool _consent = false;
  bool _busy = false;
  bool _verifyBeforeResubmit = false;

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  @override
  void dispose() {
    _name.dispose();
    _id.dispose();
    super.dispose();
  }

  Future<void> _refresh() => _request();

  Future<void> _submit() async {
    if (!_consent || !_form.currentState!.validate()) return;
    final body = <String, dynamic>{
      'name': _name.text.trim(),
      'id_number': _id.text.trim(),
      'consent_version': consentVersion,
    };
    _name.clear();
    _id.clear();
    _consent = false;
    FocusManager.instance.primaryFocus?.unfocus();
    await _request(body: body);
  }

  Future<void> _request({Map<String, dynamic>? body}) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final value = await widget.session.ordinaryIdentity(body: body);
      if (mounted) {
        setState(() {
          _state = value;
          _verifyBeforeResubmit = false;
        });
      }
    } on AccountError catch (error) {
      if (mounted) {
        setState(() {
          _verifyBeforeResubmit |= body != null && error.uncertain;
          _error = switch (error.code) {
            'ORDINARY_IDENTITY_INPUT_INVALID' => '未发送核验，请检查身份证号码、出生日期及成年条件。',
            'ORDINARY_IDENTITY_TRIAL_LIMIT' => '本轮试测额度已用完。',
            'ORDINARY_IDENTITY_TRIAL_UNAVAILABLE' => '此账号当前无法参加本轮试测。',
            _ => '暂未取得结果，请先刷新核验状态。',
          };
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final outcome = _state?['outcome'];
    final canSubmit = _state?['available'] == true &&
        (outcome == 'NOT_STARTED' || outcome == 'MISMATCH') &&
        !_verifyBeforeResubmit;
    final message = switch (outcome) {
      'MATCH' => '姓名和身份证号核验一致。',
      'MISMATCH' => '姓名和身份证号未能匹配。核对资料后可再次提交。',
      'UNKNOWN' => '核验结果尚未确认。请刷新状态，避免再次提交。',
      _ when _state?['available'] == true => '本轮试测仅供获准的成年测试人员本人操作。',
      _ when _state != null => '当前暂无可用的实名试测。',
      _ => null,
    };
    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        if (message != null) Text(message),
        if (_error != null) Text(_error!),
        if (_busy) const LinearProgressIndicator(),
        if (canSubmit)
          Form(
            key: _form,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const SizedBox(height: 16),
                const Text('经你单独同意，平台将姓名和身份证号发送给火山引擎核对。'
                    '平台保留核验结果、请求编号和同意记录，用于核对本次试测。'
                    '通过本项核验后，仍需另行办理艺人身份认证及交易资格。'),
                TextFormField(
                  controller: _name,
                  decoration: const InputDecoration(labelText: '本人姓名'),
                  maxLength: 80,
                  enableSuggestions: false,
                  autocorrect: false,
                  enabled: !_busy,
                  validator: (value) =>
                      (value ?? '').trim().isEmpty ? '请输入本人姓名' : null,
                ),
                TextFormField(
                  controller: _id,
                  decoration: const InputDecoration(labelText: '本人身份证号'),
                  obscureText: true,
                  maxLength: 18,
                  autocorrect: false,
                  enableSuggestions: false,
                  enabled: !_busy,
                  validator: (value) =>
                      RegExp(r'^\d{17}[0-9Xx]$').hasMatch((value ?? '').trim())
                          ? null
                          : '请输入 18 位身份证号',
                ),
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  value: _consent,
                  onChanged: _busy
                      ? null
                      : (value) => setState(() => _consent = value == true),
                  title: const Text('我已阅读并单独同意本次身份核验'),
                ),
                FilledButton(
                  onPressed: _consent && !_busy ? _submit : null,
                  child: const Text('提交核验'),
                ),
              ],
            ),
          ),
        TextButton(
          onPressed: _busy ? null : _refresh,
          child: const Text('刷新核验状态'),
        ),
      ],
    );
  }
}
