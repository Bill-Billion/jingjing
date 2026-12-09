import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../account/account_api.dart';
import '../../account/account_session.dart';

const _nativeIdentity = MethodChannel('jingjingshangri/native_identity');
bool get nativeArtistCapturePlatform =>
    const bool.fromEnvironment('JX_NATIVE_IDENTITY_TRIAL') &&
    !kIsWeb &&
    (defaultTargetPlatform == TargetPlatform.android ||
        defaultTargetPlatform == TargetPlatform.iOS);

class NativeArtistIdentityPage extends StatefulWidget {
  const NativeArtistIdentityPage(
      {super.key, required this.session, required this.person});
  final AccountSession session;
  final String person;

  @override
  State<NativeArtistIdentityPage> createState() =>
      _NativeArtistIdentityPageState();
}

class _NativeArtistIdentityPageState extends State<NativeArtistIdentityPage> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _number = TextEditingController();
  bool _busy = false;
  bool _consented = false;
  bool _installed = false;
  String? _error;
  Map<String, dynamic>? _status;
  Map? get _case => _status?['session'] as Map?;

  @override
  void initState() {
    super.initState();
    _initialize();
  }

  Future<void> _initialize() async {
    if (nativeArtistCapturePlatform) {
      try {
        final available = await _nativeIdentity.invokeMethod<bool>('available');
        if (!mounted) return;
        setState(() => _installed = available == true);
        if (_installed && defaultTargetPlatform == TargetPlatform.android) {
          await _nativeIdentity.invokeMethod<void>('protect', true);
        }
      } on MissingPluginException {
        return;
      } on PlatformException {
        return;
      }
    }
    if (mounted && _installed) await _run();
  }

  @override
  void dispose() {
    _name.dispose();
    _number.dispose();
    if (_installed && defaultTargetPlatform == TargetPlatform.android) {
      _nativeIdentity.invokeMethod<void>('protect', false);
    }
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_consented || _form.currentState?.validate() != true) return;
    final values = <String, dynamic>{
      'name': _name.text.trim(),
      'id_number': _number.text.trim(),
      'consent_version': 'PM04_ACTIVE_LIVENESS_TRIAL_V1',
    };
    _name.clear();
    _number.clear();
    _consented = false;
    FocusManager.instance.primaryFocus?.unfocus();
    await _run(body: values);
  }

  Future<void> _run({Map<String, dynamic>? body, String? query}) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    final epoch = widget.session.epoch;
    try {
      var state = await widget.session
          .nativeArtistIdentity(widget.person, body: body, sessionId: query);
      if (!mounted) return;
      final capture = state.remove('capture');
      setState(() => _status = state);
      if (body != null && capture is Map && _case?['id'] is String) {
        try {
          await _nativeIdentity.invokeMethod<bool>('capture', capture);
        } on PlatformException {
          if (mounted) setState(() => _error = '相机核身未完成，可读取本次会话的状态。');
          return;
        }
        if (!mounted || epoch != widget.session.epoch) return;
        state = await widget.session.nativeArtistIdentity(
          widget.person,
          sessionId: _case!['id'] as String,
        );
        if (mounted) setState(() => _status = state);
      }
    } on AccountError catch (e) {
      if (mounted) {
        setState(() => _error = switch (e.code) {
              'NATIVE_IDENTITY_ADULT_INPUT_REQUIRED' =>
                '请核对本人姓名与身份证号码。本轮仅接受成年测试人员。',
              'NATIVE_IDENTITY_PHONE_LOGIN_REQUIRED' => '请重新完成手机号登录后办理。',
              'NATIVE_IDENTITY_TRIAL_LIMIT' => '本轮核身试测额度已用完。',
              _ => '暂未取得本次结果，请刷新会话状态。'
            });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = _case?['status'];
    final canStart = _status?['available'] == true &&
        (state == null || state == 'REJECTED' || state == 'EXPIRED');
    final caption = switch (state) {
      'VERIFIED' => '本人活体与身份核验通过。',
      'REJECTED' => '本次核身未通过。',
      'EXPIRED' => '本次核身会话已过期。',
      'STARTING' || 'UNKNOWN' => '核身会话结果尚未确认。',
      'READY' => '已建立核身会话，请查询本次结果。',
      _ when !_installed => '需要安装支持火山有源活体的测试版本。',
      _ when _status?['available'] != true => '当前账号暂无可用的核身试测。',
      _ => '请本人完成有源活体核身。',
    };
    return Scaffold(
      appBar: AppBar(title: const Text('本人有源活体核身')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        Text(caption),
        if (_error != null) Text(_error!),
        if (_busy) const LinearProgressIndicator(),
        if (canStart)
          Form(
              key: _form,
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const SizedBox(height: 16),
                    const Text(
                        '经你单独同意，姓名和身份证号将提交火山引擎。相机会采集活体所需的人脸影像，火山完成活体检测和权威源人证比对。平台保存核验结论、请求编号和同意记录，可返回取消。'),
                    TextFormField(
                        controller: _name,
                        enabled: !_busy,
                        maxLength: 80,
                        keyboardType: TextInputType.name,
                        textInputAction: TextInputAction.next,
                        autocorrect: false,
                        // On Android, disabling suggestions marks this as a
                        // visible-password field and can switch off the CJK IME.
                        enableIMEPersonalizedLearning: false,
                        decoration: const InputDecoration(labelText: '本人姓名'),
                        validator: (v) =>
                            v?.trim().isNotEmpty == true ? null : '请输入本人姓名'),
                    TextFormField(
                        controller: _number,
                        enabled: !_busy,
                        maxLength: 18,
                        obscureText: true,
                        autocorrect: false,
                        enableSuggestions: false,
                        enableIMEPersonalizedLearning: false,
                        decoration: const InputDecoration(labelText: '本人身份证号'),
                        validator: (v) =>
                            RegExp(r'^\d{17}[0-9Xx]$').hasMatch(v?.trim() ?? '')
                                ? null
                                : '请输入 18 位身份证号'),
                    CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        value: _consented,
                        onChanged: _busy
                            ? null
                            : (value) =>
                                setState(() => _consented = value == true),
                        title: const Text('我已阅读并单独同意本次核身')),
                    FilledButton(
                        onPressed: _busy || !_consented ? null : _submit,
                        child: const Text('开始本人核身')),
                  ])),
        if (state == 'READY' && _case?['id'] is String)
          FilledButton(
              onPressed:
                  _busy ? null : () => _run(query: _case!['id'] as String),
              child: const Text('查询本次核身结果')),
        if (_installed)
          TextButton(
              onPressed: _busy ? null : () => _run(),
              child: const Text('刷新会话状态')),
      ]),
    );
  }
}
