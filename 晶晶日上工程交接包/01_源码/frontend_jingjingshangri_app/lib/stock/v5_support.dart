import '../rights/rights_models.dart';
import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:provider/provider.dart';
import '../account/account_api.dart';
import '../account/account_session.dart';
import '../account/account_theme.dart';
import '../account/app_visual.dart';
import '../account/read_failure_widgets.dart';
import '../pages/login/login_page.dart';
import '../trade/trade_widgets.dart';

bool v5Id(dynamic v) =>
    v is String &&
    RegExp(r'^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$')
        .hasMatch(v);
bool v5Hash(dynamic v) => v is String && RegExp(r'^[0-9a-f]{64}$').hasMatch(v);
bool v5Int(dynamic v, {int min = 0, int max = 900000000000}) =>
    v is int && v >= min && v <= max;
bool v5Date(dynamic v) => v is String && DateTime.tryParse(v) != null;
void v5Require(bool ok) {
  if (!ok) {
    throw const AccountError(502, 'INVALID_V5_RESPONSE', uncertain: true);
  }
}

Map<String, dynamic> v5Map(dynamic v) {
  v5Require(v is Map<String, dynamic>);
  return v as Map<String, dynamic>;
}

List<dynamic> v5Rows(dynamic v, {int max = 100}) {
  v5Require(v is List && v.length <= max);
  return v as List;
}

List<String> v5Ids(dynamic v, {int max = 100}) {
  final r = v5Rows(v, max: max);
  v5Require(r.every(v5Id) && r.toSet().length == r.length);
  return r.cast<String>();
}

String v5Money(int n) => '¥${n ~/ 100}.${(n % 100).toString().padLeft(2, '0')}';
List<String> v5InputIds(dynamic v) {
  final ids = '$v'
      .trim()
      .split(RegExp(r'[\s,，;；]+'))
      .where((x) => x.isNotEmpty)
      .toList();
  if (ids.any((x) => !v5Id(x)) || ids.toSet().length != ids.length) {
    throw const AccountError(400, 'INVALID_ID');
  }
  return ids;
}

int v5InputInt(dynamic v, {int min = 1, int max = 900000000000}) {
  final n = int.tryParse('$v');
  if (n == null || n < min || n > max) {
    throw const AccountError(400, 'INVALID_AMOUNT');
  }
  return n;
}

int v5InputMoney(dynamic v) {
  final s = '$v'.trim();
  if (!RegExp(r'^[0-9]+(?:\.[0-9]{1,2})?$').hasMatch(s)) {
    throw const AccountError(400, 'INVALID_AMOUNT');
  }
  final p = s.split('.');
  final n = int.parse(p[0]) * 100 +
      (p.length == 1 ? 0 : int.parse(p[1].padRight(2, '0')));
  if (n < 1 || n > 900000000000) {
    throw const AccountError(400, 'INVALID_AMOUNT');
  }
  return n;
}

String v5InputDate(dynamic v) {
  final d = DateTime.tryParse('$v');
  if (d == null) throw const AccountError(400, 'INVALID_DATE');
  return d.toUtc().toIso8601String();
}

String v5LocalDate(dynamic value) {
  final date = DateTime.tryParse('${value ?? ''}')?.toLocal();
  if (date == null) return '';
  String two(int n) => n.toString().padLeft(2, '0');
  return '${date.year}-${two(date.month)}-${two(date.day)} ${two(date.hour)}:${two(date.minute)}';
}

String v5DateZone(dynamic value) {
  final offset =
      (DateTime.tryParse('${value ?? ''}')?.toLocal() ?? DateTime.now())
          .timeZoneOffset;
  final minutes = offset.inMinutes.abs();
  final hours = (minutes ~/ 60).toString().padLeft(2, '0');
  final remainder = (minutes % 60).toString().padLeft(2, '0');
  return '本机本地时间（UTC${offset.isNegative ? '-' : '+'}$hours:$remainder），提交时转为UTC。';
}

Future<String?> v5PickDateTime(BuildContext context, dynamic current,
    {DateTime? earliest, DateTime? latest}) async {
  var initial =
      DateTime.tryParse('${current ?? ''}')?.toLocal() ?? DateTime.now();
  final first = earliest?.toLocal(), last = latest?.toLocal();
  if (first != null && initial.isBefore(first)) initial = first;
  if (last != null && initial.isAfter(last)) initial = last;
  final sameDay =
      first != null && last != null && DateUtils.isSameDay(first, last);
  final date = sameDay
      ? first
      : await showDatePicker(
          context: context,
          initialDate: initial,
          firstDate:
              first ?? DateTime(initial.year < 1900 ? initial.year : 1900),
          lastDate: last ??
              DateTime(initial.year > 2200 ? initial.year + 1 : 2200, 12, 31),
          helpText: '选择本地日期',
          cancelText: '返回',
          confirmText: '下一步',
          builder: (context, child) => Localizations.override(
              context: context,
              locale: const Locale('zh', 'CN'),
              delegates: const [
                GlobalMaterialLocalizations.delegate,
                GlobalWidgetsLocalizations.delegate
              ],
              child: AccountTheme(child: child!)));
  if (date == null || !context.mounted) return null;
  final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(initial),
      helpText: '选择本地时间',
      cancelText: '返回',
      confirmText: '确定',
      builder: (context, child) => Localizations.override(
          context: context,
          locale: const Locale('zh', 'CN'),
          delegates: const [
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate
          ],
          child: AccountTheme(
              child: MediaQuery(
                  data: MediaQuery.of(context)
                      .copyWith(alwaysUse24HourFormat: true),
                  child: child!))));
  if (time == null || !context.mounted) return null;
  final selected =
      DateTime(date.year, date.month, date.day, time.hour, time.minute);
  if (selected.year != date.year ||
      selected.month != date.month ||
      selected.day != date.day ||
      selected.hour != time.hour ||
      selected.minute != time.minute) {
    ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('该本地时间受时区切换影响，请重新选择有效日期和时间。')));
    return null;
  }
  if (first != null && selected.isBefore(first) ||
      last != null && selected.isAfter(last)) {
    ScaffoldMessenger.of(context)
        .showSnackBar(const SnackBar(content: Text('请选择原可约时段内的时间。')));
    return null;
  }
  return v5LocalDate(selected.toIso8601String());
}

Widget v5DateField(BuildContext context,
        {required String label,
        required dynamic value,
        required void Function(String) onChanged,
        TextEditingController? controller,
        bool enabled = true,
        bool required = true,
        String? hint,
        (DateTime, DateTime)? dateRange}) =>
    TextFormField(
        key: controller == null ? ValueKey('$label:$value') : null,
        controller: controller,
        initialValue: controller == null ? v5LocalDate(value) : null,
        enabled: enabled,
        readOnly: true,
        decoration: InputDecoration(
            labelText: label,
            hintText: dateRange != null &&
                    DateUtils.isSameDay(
                        dateRange.$1.toLocal(), dateRange.$2.toLocal())
                ? '选择时间'
                : '选择日期与时间',
            helper: Text([v5DateZone(controller?.text ?? value), if (hint != null) hint].join('\n'),
                style: const TextStyle(
                    fontSize: 12, height: 1.5, color: AccountTheme.muted)),
            errorMaxLines: 6,
            prefixIcon: const Icon(Icons.calendar_today_outlined),
            suffixIcon: !required && '${value ?? ''}'.isNotEmpty
                ? IconButton(
                    tooltip: '清空$label',
                    onPressed: enabled ? () => onChanged('') : null,
                    icon: const Icon(Icons.clear))
                : null),
        onTap: enabled
            ? () async {
                final selected = await v5PickDateTime(
                    context, controller?.text ?? value,
                    earliest: dateRange?.$1, latest: dateRange?.$2);
                if (selected != null && context.mounted) onChanged(selected);
              }
            : null,
        validator: (v) => required && (v == null || DateTime.tryParse(v) == null)
            ? '请选择$label'
            : null);

List<Map<String, dynamic>> v5InputSlots(dynamic raw) {
  if (raw is! List || raw.isEmpty || raw.length > 60) {
    throw const AccountError(400, 'INVALID_AUDITION_SLOTS');
  }
  return raw.map((slot) {
    final start = v5InputDate(slot['starts_at']),
        end = v5InputDate(slot['ends_at']);
    if (!DateTime.parse(start).isBefore(DateTime.parse(end))) {
      throw const AccountError(400, 'INVALID_AUDITION_SLOTS');
    }
    return {'starts_at': start, 'ends_at': end};
  }).toList();
}

Widget v5SlotsField(BuildContext context,
    {required dynamic value,
    required void Function(List<Map<String, dynamic>>) onChanged,
    required bool enabled}) {
  final slots = value is List
      ? value.map((slot) => Map<String, dynamic>.from(slot as Map)).toList()
      : <Map<String, dynamic>>[];
  return tradeSection('可预约时段', [
    if (slots.isEmpty) appNotice('尚未选择可预约时段；不会预填业务时间。'),
    for (var i = 0; i < slots.length; i++) ...[
      v5DateField(context,
          label: '第${i + 1}段开始时间',
          value: slots[i]['starts_at'],
          enabled: enabled, onChanged: (v) {
        slots[i]['starts_at'] = v;
        onChanged(slots);
      }),
      v5DateField(context,
          label: '第${i + 1}段结束时间',
          value: slots[i]['ends_at'],
          enabled: enabled, onChanged: (v) {
        slots[i]['ends_at'] = v;
        onChanged(slots);
      }),
      tradeButton(
          '移除第${i + 1}个时段',
          enabled
              ? () {
                  slots.removeAt(i);
                  onChanged(slots);
                }
              : null,
          outline: true)
    ],
    tradeButton(
        '添加可预约时段',
        enabled && slots.length < 60
            ? () => onChanged([
                  ...slots,
                  {'starts_at': '', 'ends_at': ''}
                ])
            : null,
        outline: true)
  ]);
}

class V5Page<T> {
  V5Page(this.items, this.cursor);
  final List<T> items;
  final String? cursor;
  static V5Page<T> parse<T>(Map<String, dynamic> d, T Function(dynamic) parse,
      {String? previous}) {
    v5Require(d['next_cursor'] == null ||
        v5Id(d['next_cursor']) && d['next_cursor'] != previous);
    return V5Page(v5Rows(d['items']).map(parse).toList(), d['next_cursor']);
  }
}

class V5Api extends ChangeNotifier {
  V5Api(this.session, this.domain);
  final AccountSession session;
  final String domain;
  int writes = 0;
  String get base => '/api/v1/$domain';
  bool get denied => switch (domain) {
        'stock' => session.stockAccessDenied,
        'notices' => session.noticesAccessDenied,
        'auditions' => session.auditionsAccessDenied,
        'guardians' => session.isDomainDenied('/api/v1/guardians/'),
        'wallet' => session.walletAccessDenied,
        'gigs' => session.gigsAccessDenied,
        _ => true,
      };
  List<Map<String, dynamic>> get pendingOperations => switch (domain) {
        'stock' => session.stockPending,
        'notices' => session.noticesPending,
        'auditions' => session.auditionsPending,
        'wallet' => session.walletPending,
        'gigs' => session.gigsPending,
        _ => [],
      };
  Future<void> retryAccess() => switch (domain) {
        'stock' => session.retryStockAccess(),
        'notices' => session.retryNoticesAccess(),
        'auditions' => session.retryAuditionsAccess(),
        'wallet' => session.retryWalletAccess(),
        'gigs' => session.retryGigsAccess(),
        _ => Future.value(),
      };
  String owner({bool personal = false}) {
    if (!session.isLoggedIn) {
      throw const AccountError(401, 'AUTHENTICATION_REQUIRED');
    }
    final assignedOrganizationMember = ['auditions', 'gigs'].contains(domain) &&
        session.party?['kind'] == 'ORGANIZATION' &&
        (session.selected?['membership']?['roles'] as List?)
                ?.contains('MEMBER') ==
            true;
    if (denied ||
        session.partyId == null ||
        !session.isOwner && !assignedOrganizationMember ||
        session.selected?['membership']?['current_status'] != 'ACTIVE' ||
        ['SUSPENDED', 'CLOSED'].contains(session.party?['current_status']) ||
        personal && session.party?['kind'] != 'PERSON') {
      throw const AccountError(403, 'V5_OWNER_REQUIRED');
    }
    return session.partyId!;
  }

  void check(int epoch, String? party) {
    if (epoch != session.epoch ||
        !session.isLoggedIn ||
        denied ||
        party != null && party != owner()) {
      throw const AccountError(0, 'CONTEXT_CHANGED');
    }
  }

  String path(String suffix) {
    if (!suffix.startsWith('/') || suffix.contains('..')) {
      throw const AccountError(400, 'INVALID_PATH');
    }
    return '$base$suffix';
  }

  String key(String id) {
    if (!v5Id(id)) throw const AccountError(400, 'INVALID_ID');
    return id;
  }

  Future<T> get<T>(String suffix, T Function(Map<String, dynamic>) parse,
      {bool account = false, Map<String, dynamic>? query}) async {
    final p = account ? null : owner(), epoch = session.epoch;
    final d = await session.read(path(suffix), actingParty: p, query: query);
    check(epoch, p);
    return parse(d);
  }

  Future<T> post<T>(String suffix, Map<String, dynamic> body,
      T Function(Map<String, dynamic>) parse,
      {int? version}) async {
    if (utf8.encode(jsonEncode(body)).length > 65536) {
      throw const AccountError(413, 'FORM_TOO_LARGE');
    }
    final p = owner(), epoch = session.epoch;
    writes++;
    notifyListeners();
    try {
      final d = await session.write('POST', path(suffix),
          actingParty: p, body: body, version: version, validate: (d) {
        parse(d);
      });
      check(epoch, p);
      return parse(d);
    } finally {
      writes--;
      notifyListeners();
    }
  }

  Map<String, dynamic>? pending(String suffix) =>
      session.pending('POST', path(suffix), actingParty: session.partyId);
  Future<T> retry<T>(String suffix, T Function(Map<String, dynamic>) parse,
      {Future<void> Function()? reread}) async {
    final op = pending(suffix);
    if (op == null || op['bytes'] != null) {
      throw const AccountError(409, 'NO_PENDING_OPERATION');
    }
    final recovered = await session.recoverCommitted('POST', path(suffix),
        actingParty: session.partyId, validate: (d) {
      parse(d);
    });
    if (recovered != null) return parse(recovered);
    if (!originalOperationKinds.containsKey(path(suffix))) await reread?.call();
    return post(suffix, v5Map(op['body']), parse, version: op['version']);
  }

  Future<Uint8List> bytes(String suffix,
      {bool account = false, int max = 50 * 1024 * 1024}) async {
    final p = account ? null : owner(), epoch = session.epoch;
    final b = await session.readBytes(path(suffix), actingParty: p);
    check(epoch, p);
    v5Require(b.isNotEmpty && b.length <= max);
    return b;
  }
}

// Layout ownership only: the form retains the sole action and all write state.
class _V5ActionScope extends InheritedWidget {
  const _V5ActionScope({required this.form, required super.child});
  final V5FormState? form;
  @override
  bool updateShouldNotify(_V5ActionScope oldWidget) => form != oldWidget.form;
}

class V5Frame extends StatefulWidget {
  const V5Frame(
      {super.key,
      required this.api,
      required this.title,
      required this.children,
      this.embedded = false,
      this.plaza = false,
      this.footer});
  final Widget? footer;
  final bool embedded, plaza;
  final V5Api api;
  final String title;
  final List<Widget> children;
  @override
  State<V5Frame> createState() => _V5FrameState();
}

class _V5FrameState extends State<V5Frame> {
  final _forms = <V5FormState>{};
  bool _confirmingLeave = false, _updateScheduled = false;

  bool get locked =>
      widget.api.writes > 0 ||
      widget.api.pendingOperations.isNotEmpty ||
      widget.api.session.pending('POST', '/api/v1/supply/assets',
              actingParty: widget.api.session.partyId) !=
          null ||
      _forms.any((form) => form.busy || form.pending != null);
  bool get dirty => _forms.any((form) => form.dirty);

  void formChanged() {
    if (_updateScheduled) return;
    _updateScheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _updateScheduled = false;
      if (mounted) setState(() {});
    });
  }

  Future<void> leave() async {
    if (_confirmingLeave) return;
    if (locked) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('操作结果尚未确认，请先恢复原请求核对。')));
      return;
    }
    if (dirty) {
      _confirmingLeave = true;
      final confirmed = await _v5DiscardChanges(context, widget.api.session);
      _confirmingLeave = false;
      if (!mounted || !confirmed || locked) return;
    }
    if (!mounted || ModalRoute.of(context)?.isCurrent != true) return;
    if (Navigator.canPop(context)) {
      Navigator.pop(context);
    } else {
      Navigator.pushReplacementNamed(context, '/my');
    }
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
      animation: widget.api,
      builder: (context, _) {
        final candidates = _forms
            .where((form) => form.mounted && form.widget.actionInFooter)
            .toList();
        // Ambiguous ownership falls back to each form's original inline action.
        final footerForm = widget.footer == null && candidates.length == 1
            ? candidates.single
            : null;
        final footer = widget.footer ?? footerForm?._action();
        return _V5ActionScope(
            form: footerForm,
            child: PopScope(
                canPop: !locked && !dirty,
                onPopInvokedWithResult: (didPop, result) {
                  if (!didPop) leave();
                },
                child: widget.embedded
                    ? AccountTheme(
                        plaza: widget.plaza,
                        child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              ...widget.children,
                              if (footer != null) footer
                            ]))
                    : tradeScaffold(context, widget.title, widget.children,
                        onBack: leave, footer: footer, plaza: widget.plaza)));
      });
}

Future<bool> _v5DiscardChanges(BuildContext context, AccountSession session,
    {bool changingSelection = false}) async {
  final epoch = session.epoch, party = session.partyId;
  final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
            title: Text(changingSelection ? '更换当前选择？' : '离开当前页面？'),
            content: Text(
                changingSelection ? '更换后将清空尚未提交的填写内容。' : '还有尚未提交的内容，离开后将丢失。'),
            actions: [
              TextButton(
                  onPressed: () => Navigator.pop(context, false),
                  child: const Text('继续填写')),
              FilledButton(
                  onPressed: () => Navigator.pop(context, true),
                  child: Text(changingSelection ? '放弃填写并更换' : '放弃填写并离开')),
            ],
          ));
  return confirmed == true &&
      epoch == session.epoch &&
      party == session.partyId;
}

class V5Gate extends StatelessWidget {
  const V5Gate(
      {super.key,
      required this.domain,
      required this.route,
      required this.builder,
      this.account = false,
      this.personal = false,
      this.embedded = false,
      this.showExpired = false,
      this.expiredLabel,
      this.stateKey});
  final bool embedded, showExpired;
  final String? expiredLabel;
  // Only public catalogue filters keep state across global-city updates.
  // Account/party/epoch changes still discard all prior state.
  final String domain, route;
  // A changing return query need not discard an embedded page's local filters.
  final String? stateKey;
  final bool account, personal;
  final Widget Function(AccountSession) builder;
  @override
  Widget build(BuildContext context) {
    final s = context.watch<AccountSession>(), api = V5Api(s, domain);
    var allowed = s.isLoggedIn && !api.denied;
    if (!account) {
      try {
        api.owner(personal: personal);
      } on AccountError {
        allowed = false;
      }
    }
    if (!allowed && showExpired && readSessionExpired(s)) {
      return ReadSessionExpiredPage(
          returnRoute: route, label: expiredLabel ?? '原页面', embedded: embedded);
    }
    final expired = readSessionExpired(s);
    final unavailable = <Widget>[
      tradeHeading(expired ? '登录状态已过期' : '先确认办事身份', eyebrow: '本人记录 / 私有资料'),
      appNotice(expired
          ? '请重新登录并核对原页面。私有内容已清空，不会自动继续原操作。'
          : api.denied
              ? '当前记录权限已失效，私有资料已清空。请重新核对身份。'
              : personal
                  ? '请选择本人的个人负责人身份。'
                  : ['auditions', 'gigs'].contains(domain)
                      ? '登录并选择有效本人、负责人或获授权机构成员身份后办理。'
                      : '登录并选择有效负责人身份后办理。'),
      tradeButton(
          expired ? '重新登录' : '前往账号与身份',
          () => s.isLoggedIn
              ? Navigator.pushNamed(context, '/account')
              : Navigator.push(
                  context,
                  MaterialPageRoute(
                      builder: (_) => LoginPage(returnRoute: route)))),
      if (api.denied)
        tradeButton('重新核对权限', () async {
          try {
            await api.retryAccess();
          } catch (_) {}
        }, outline: true),
    ];
    return allowed
        ? KeyedSubtree(
            key: ValueKey(
                '${s.epoch}:${s.partyId}:$domain:${stateKey ?? route}'),
            child: builder(s))
        : embedded
            ? Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: unavailable)
            : tradeScaffold(context, '账号与权限', unavailable);
  }
}

String v5Error(AccountError e, {bool writing = false}) {
  if ([
    'MARKETPLACE_CONTRACT_RULE_REQUIRED',
    'MARKETPLACE_CONTRACT_RATE_MISMATCH'
  ].contains(e.code)) {
    return '现货分配规则尚未就绪或费率不符，请工作人员核对18%规则后恢复原请求。暂不能进入付款。';
  }
  if (e.status == 412) return '记录已有新版本。输入已保留，请读取最新状态并重新确认。';
  if (e.code == 'NOTICE_NOT_OPEN' &&
      e.details.any((detail) =>
          detail['field'] == 'notice' && detail['reason'] == 'WITHDRAWN')) {
    return '该通告已撤回，暂不可查看或投稿';
  }
  if (const ['MCN_EMPLOYEE_SCOPE_REQUIRED', 'ARTIST_DELEGATION_REQUIRED']
      .contains(e.code)) {
    return '当前缺少本艺人试镜或材料管理授权，请机构负责人核对后重新读取。';
  }
  if ([403, 404].contains(e.status)) return '当前身份不能读取或办理这份记录，私有内容已清空。';
  const messages = {
    'CONSUMER_MONTHLY_LIMIT_EXCEEDED':
        '本次操作超过你设置的月度额度，请到个人月度限额核对占用和待确认金额；不要重复付款。',
    'CONSUMER_LIMIT_COOLING_PERIOD': '提高额度还需要等待，请刷新并核对最早可确认时间。',
    'CONSUMER_LIMIT_CHANGE_NOT_PENDING': '该提额申请已处理或不存在，请读取当前记录。',
    'CONSUMER_LIMIT_UNCHANGED': '额度与当前设置相同，请读取当前记录。',
    'CONSUMER_USAGE_REVIEW_REQUIRED': '本月记录需要核对，暂不显示可用额度，请联系平台。',
    'AUTHENTICATION_REQUIRED': '请先登录并核对办事身份。',
    'INVALID_ID': '请选择有效记录，或核对原记录编号。',
    'INVALID_AMOUNT': '金额须为正数且最多两位小数；次数和时限须为约定范围内整数。',
    'INVALID_DATE': '请填写有效日期和时间。',
    'INVALID_V5_RESPONSE': '接口返回未通过核对，请重新读取原记录。',
    'PENDING_OPERATION_CHANGED': '前一次操作尚未核实，请先恢复原内容。',
    'CUSTODY_PROVIDER_NOT_CONNECTED': '消费者资金托管服务尚未接通，本次未充值或扣款。',
    'PAYMENT_PROVIDER_NOT_ENABLED': '付款服务尚未启用，请保留原订单等待核对。',
    ...rightsErrors,
    'STOCK_SALES_RULE_NOT_PUBLISHED': '本商品尚无可用的已审销售说明，或说明已停用。请重新选择，或联系平台先发布。',
    'STOCK_SALES_RULE_CHANGED': '商品或销售说明已变化，请重新读取并核对本次版本。',
    'STOCK_REVISION_NOT_ALLOWED': '该版本已有后续修订、已被替换或正在处理权利问题。请查看最新版本与审核记录。',
    'STOCK_RIGHTS_HOLD': '作品权利已暂停，已购文件也需等待独立复核。',
    'STOCK_NOT_LISTED': '作品当前未公开销售，请重新读取商品。',
    'STOCK_LICENSE_NOT_ACTIVE': '本单许可尚未生效、已暂停或已撤回，请查看原付款和售后记录。',
    'STOCK_L1_REQUIRED': '这位艺人缺少有效L1记录，请到人物与认证查看。',
    'STOCK_HALO_REVIEW_REQUIRED': '需有效的主角光环人工审核；缴费、待审或补件不等于通过。',
    'STOCK_SALE_CONSENT_REQUIRED': '全部出镜人须有覆盖现货销售与公开展示的有效同意。',
    'STOCK_SEPARATE_PREVIEW_REQUIRED': '正式文件与预览须分别上传，内容不能相同。',
    'STOCK_RECEIPT_NOT_READY': '请先成功取得本次文件、刷新通知并标记已读，再明确确认收件。',
    'STOCK_AFTERCARE_PENDING': '本单售后正在处理，暂不能继续交付或付款。',
    'NOTICE_PRIVATE_CONTACT_FORBIDDEN': '通告与投稿不填写站外联系方式或付款引导。',
    'NOTICE_NOT_OPEN': '该通告当前暂不可查看或投稿',
    'NOTICE_SUBMISSION_CONSENT_REQUIRED': '本次投递需要本人对具体接收方的合作投稿授权。',
    'AUDITION_L2_REQUIRED': '试镜方案需要有效的主角光环人工审核，缴费不等于通过。',
    'AUDITION_OFFER_OWNER_CONTEXT_REQUIRED':
        '获授权机构成员可办理实际分派的预约与会话。首次方案和私人材料由负责人按实际授权办理。',
    'ARTIST_PERSONAL_CONFIRMATION_REQUIRED': '这项私人归档授权须由艺人本人单独确认。',
    'UNSAFE_AUDITION_REQUEST': '请核对用途和正规场地；当前预约不能通过安全条件。',
    'AUDITION_TIME_NOT_AVAILABLE': '请在所选可约窗口内选择本次真实起止时间，单次不超过24小时。',
    'AUDITION_APPOINTMENT_NOT_STARTED': '尚未到预约时间，请在约定时间后签到',
    'COMMERCIAL_ORDER_REQUIRED': '只有原商业订单及其有效参与方可以进入本单会话。',
    'COMMERCIAL_CASE_CLOSED': '合作工单已关闭，沟通已结束。获准参与方可查看原工单记录。',
    'COMMERCIAL_ACCEPTANCE_REQUIRED': '当前合作未满足会话开放条件，请查看双方确认和撤回状态。',
    'COMMERCIAL_CONVERSATION_AWAITING_PAYMENT': '原商业订单尚无核实收款，会话未开放。',
    'COMMERCIAL_CONVERSATION_FROZEN': '原订单或独立客服已冻结本单会话，当前不能继续写入或读取联系卡。',
    'COMMERCIAL_CONVERSATION_ARCHIVED': '本单会话已归档，当前不能继续写入或读取联系卡。',
    'COMMERCIAL_MESSAGE_HIDDEN': '本条消息已被独立客服隐藏，原附件与内容已清空。',
    'MESSAGE_REQUIRES_MODERATION': '请只填写本单业务内容，不包含站外联系方式或付款引导。',
    'CONTACT_CONSENT_REQUIRED': '请明确选择本单联系卡授予或撤回；授予时填写真实有效联系电话。',
    'AUDITION_DELIVERY_COUNT_MISMATCH': '取样数量须与本单审核规则一致。',
    'AUDITION_DELIVERY_OPTIONS_CHANGED': '本预约材料或授权已变化，请重新读取并选择。',
    'AUDITION_DELIVERY_READ_FAILED': '未能重新核对本预约材料，本次尚未提交，请检查网络后重试。',
    'AUDITION_DISPUTE_ALREADY_OPEN': '本单已有待处理争议，请沿原争议补交依据，不要重复发起。',
    'AUDITION_DISPUTE_REQUIRED': '当前没有待处理争议，请刷新原预约核对。',
    'AUDITION_DISPUTE_PARTY_REQUIRED': '请由本单当事人使用获准身份补交本人的依据。',
    'AUDITION_EVIDENCE_REQUIRED': '请先上传本次争议的私有依据，再确认补交。',
    'AUDITION_TRAVEL_EVIDENCE_REQUIRED': '请先上传本次真实行程的私有依据，再记录出发或到场。',
    'AUDITION_NOT_DELIVERABLE': '本预约当前不能交付，请核对付款、接单、争议及改期状态。',
    'AUDITION_CONVERSATION_NOT_OPEN': '本单会话尚未开放或已冻结，请核对实际付款和接单状态。',
    'WALLET_ACCOUNT_REQUIRED': '尚未开立个人账本，请先阅读并接受有效规则。',
    'WALLET_NOT_FOUND': '本人的账本或订单记录尚不存在。',
    'WALLET_RULE_CHANGED': '规则版本已变化，请重新阅读并确认当前有效规则。',
    'FREE_REWARD_NOT_CONFIGURED': '本项免费奖励尚未配置，未发放晶钻。',
    'POINTS_REVERSAL_PENDING': '退款对应晶钻待冲回，将从未来奖励抵扣，不追收现金。',
    'PRIVATE_CONTENT_MISMATCH': '私有文件校验失败，本次不能记为成功查看。',
    'CONTEXT_CHANGED': '办事身份已变化，原页面私有内容已清空。',
  };
  final specific = messages[e.code];
  if (specific != null &&
      !(writing &&
          e.uncertain &&
          ['INVALID_V5_RESPONSE', 'PRIVATE_CONTENT_MISMATCH']
              .contains(e.code))) {
    return specific;
  }
  if (writing && e.uncertain) {
    return '本次操作结果待核对。请恢复原请求，不能另换内容或重复发起。';
  }
  return e.status == 0 || e.status >= 500
      ? writing
          ? '本次未能完成，请核对原记录后再办理。'
          : '暂时无法读取，请检查网络后重新读取本页。重读不会重复提交业务。'
      : '本次未能办理，请核对原记录。原因：${e.code}';
}

class V5Field {
  const V5Field(this.keyName, this.label,
      {this.type = 'text',
      this.required = true,
      this.choices,
      this.hint,
      this.maxLength,
      this.wrapChoices = false});
  final String keyName, label, type;
  final bool required, wrapChoices;
  final Map<String, String>? choices;
  final String? hint;
  final int? maxLength;
}

Future<bool> v5Confirm(
    BuildContext context, V5Api api, String title, List<Widget> facts,
    {ThemeData? theme}) {
  final epoch = api.session.epoch, party = api.session.partyId;
  return showDialog<bool>(
      context: context,
      builder: (c) => AnimatedBuilder(
          animation: api.session,
          builder: (context, _) {
            final same = epoch == api.session.epoch &&
                party == api.session.partyId &&
                api.session.isLoggedIn &&
                !api.denied;
            return Theme(
                data: theme ?? AccountTheme.data,
                child: AlertDialog(
                    title: Text(title),
                    content: SingleChildScrollView(
                        child: Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: same
                                ? facts
                                : [appNotice('办事身份已变化，原确认内容已清空。')])),
                    actions: [
                      TextButton(
                          onPressed: () => Navigator.pop(c, false),
                          child: const Text('返回核对')),
                      FilledButton(
                          onPressed: same ? () => Navigator.pop(c, true) : null,
                          child: const Text('确认办理'))
                    ]));
          })).then((v) => v == true);
}

class V5Form extends StatefulWidget {
  const V5Form(
      {super.key,
      required this.api,
      required this.title,
      required this.action,
      required this.suffix,
      required this.fields,
      required this.buildBody,
      required this.parse,
      this.initial = const {},
      this.version,
      this.restore,
      this.reload,
      this.onSuccess,
      this.canSubmit = true,
      this.disableUntilRequired = false,
      this.actionInFooter = false,
      this.beforeSubmit,
      this.facts = const [],
      this.factsBuilder,
      this.beforeField,
      this.dateBounds,
      this.resetOnChange = const {},
      this.extra});
  final V5Api api;
  final bool canSubmit, actionInFooter, disableUntilRequired;
  final Future<void> Function(Map<String, dynamic>)? beforeSubmit;
  final String title, action, suffix;
  final List<V5Field> fields;
  final Map<String, dynamic> initial;
  final (DateTime, DateTime)? Function(V5Field, Map<String, dynamic>)?
      dateBounds;
  final Map<String, List<String>> resetOnChange;
  final Map<String, dynamic> Function(Map<String, dynamic>) buildBody;
  final Map<String, dynamic> Function(Map<String, dynamic>)? restore;
  final void Function(Map<String, dynamic>) parse;
  final int? version;
  final Future<int?> Function()? reload;
  final void Function(Map<String, dynamic>)? onSuccess;
  final List<Widget> facts;
  final List<Widget> Function(Map<String, dynamic>)? factsBuilder;
  // Optional UI-only insertion; omitted callers retain their flat field order.
  final List<Widget> Function(
          V5Field, Map<String, dynamic>, void Function(String, dynamic), bool)?
      beforeField;
  final List<Widget> Function(
      Map<String, dynamic>, void Function(String, dynamic), bool)? extra;
  @override
  V5FormState createState() => V5FormState();
}

class V5FormState extends State<V5Form>
    with AutomaticKeepAliveClientMixin<V5Form> {
  var form = GlobalKey<FormState>();
  final controllers = <String, TextEditingController>{};
  final values = <String, dynamic>{};
  String? error, notice;
  bool busy = false,
      conflict = false,
      fresh = false,
      reviewed = false,
      completed = false;
  int? version;
  int ticket = 0;
  _V5FrameState? _frame;
  late String _initialInput;
  late (AccountSession, int, String?) _identity;
  bool _confirmingLeave = false;
  Map<String, dynamic>? get pending => widget.api.pending(widget.suffix);
  String get _input {
    final input = {
      ...values,
      for (final field in widget.fields)
        field.keyName: controllers[field.keyName]?.text ??
            values[field.keyName] ??
            (field.type == 'bool'
                ? false
                : field.type == 'slots'
                    ? <dynamic>[]
                    : null)
    };
    return jsonEncode(
        {for (final key in input.keys.toList()..sort()) key: input[key]});
  }

  bool get dirty => !completed && _input != _initialInput;

  /// Use before a parent changes the selection that replaces this form.
  /// Unknown writes must be recovered even if the user wants another selection.
  Future<bool> confirmDiscardChanges() async {
    if (_confirmingLeave) return false;
    if ((_frame?.locked ?? false) || busy || pending != null) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('操作结果尚未确认，请先恢复原请求核对。')));
      return false;
    }
    if (!dirty) return true;
    _confirmingLeave = true;
    final discard = await _v5DiscardChanges(context, widget.api.session,
        changingSelection: true);
    _confirmingLeave = false;
    return mounted && discard && !busy && pending == null;
  }

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    version = widget.version;
    values.addAll(widget.initial);
    final op = pending;
    if (op != null) {
      values
          .addAll(widget.restore?.call(v5Map(op['body'])) ?? v5Map(op['body']));
    }
    for (final f in widget.fields) {
      if (f.type != 'bool' && f.type != 'slots' && f.choices == null) {
        controllers[f.keyName] = TextEditingController(
            text: f.type == 'datetime'
                ? v5LocalDate(values[f.keyName])
                : '${values[f.keyName] ?? ''}');
      }
    }
    _initialInput = _input;
    _identity = (
      widget.api.session,
      widget.api.session.epoch,
      widget.api.session.partyId
    );
    widget.api.session.addListener(_sessionChanged);
    for (final controller in controllers.values) {
      controller.addListener(_inputChanged);
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final frame = context.findAncestorStateOfType<_V5FrameState>();
    if (frame == _frame) return;
    _frame?._forms.remove(this);
    _frame?.formChanged();
    _frame = frame;
    _frame?._forms.add(this);
    _frame?.formChanged();
  }

  void _inputChanged() {
    if (!mounted) return;
    setState(() {});
    _frame?.formChanged();
  }

  void _sessionChanged() {
    final identity = (
      widget.api.session,
      widget.api.session.epoch,
      widget.api.session.partyId
    );
    if (_identity == identity) return;
    _identity = identity;
    ticket++;
    form = GlobalKey<FormState>();
    values.clear();
    for (final controller in controllers.values) {
      controller.clear();
    }
    _initialInput = _input;
    setState(() {
      busy = conflict = fresh = reviewed = completed = false;
      error = notice = null;
      version = null;
    });
    _frame?.formChanged();
  }

  @override
  void didUpdateWidget(covariant V5Form oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.actionInFooter != oldWidget.actionInFooter ||
        widget.canSubmit != oldWidget.canSubmit ||
        widget.action != oldWidget.action) {
      _frame?.formChanged();
    }
    // Reading private media can advance the parent record before any input.
    // Only pristine forms follow that version; drafts and uncertain writes
    // retain their original concurrency boundary and explicit recovery flow.
    if (widget.api.session == oldWidget.api.session &&
        widget.suffix == oldWidget.suffix &&
        widget.version != oldWidget.version &&
        !busy &&
        !dirty &&
        !conflict &&
        !completed &&
        pending == null) {
      version = widget.version;
    }
    if (widget.api.session != oldWidget.api.session) {
      oldWidget.api.session.removeListener(_sessionChanged);
      widget.api.session.addListener(_sessionChanged);
      _sessionChanged();
    }
  }

  @override
  void dispose() {
    ticket++;
    widget.api.session.removeListener(_sessionChanged);
    _frame?._forms.remove(this);
    _frame?.formChanged();
    for (final c in controllers.values) {
      c.dispose();
    }
    super.dispose();
  }

  void change(String key, dynamic value) {
    setState(() {
      final previous = values[key];
      values[key] = value;
      controllers[key]?.text = value is List ? value.join(', ') : '$value';
      if (previous != value) {
        for (final dependent in widget.resetOnChange[key] ?? const <String>[]) {
          values.remove(dependent);
          controllers[dependent]?.clear();
        }
      }
    });
    _frame?.formChanged();
  }

  Future<void> latest() async {
    final t = ++ticket,
        epoch = widget.api.session.epoch,
        p = widget.api.owner();
    setState(() {
      busy = true;
      error = null;
    });
    _frame?.formChanged();
    try {
      final v = await widget.reload!();
      widget.api.check(epoch, p);
      if (!mounted || t != ticket) return;
      setState(() {
        version = v;
        fresh = true;
        reviewed = false;
      });
    } on AccountError catch (e) {
      if (mounted && t == ticket) setState(() => error = v5Error(e));
    } finally {
      if (mounted && t == ticket) setState(() => busy = false);
      _frame?.formChanged();
    }
  }

  Future<void> submit() async {
    if (busy || completed) return;
    final op = pending;
    if (op == null &&
        (!widget.canSubmit ||
            !form.currentState!.validate() ||
            conflict && !reviewed)) {
      return;
    }
    Map<String, dynamic> body;
    try {
      for (final c in controllers.entries) {
        values[c.key] = c.value.text;
      }
      body = op == null ? widget.buildBody(values) : v5Map(op['body']);
    } on AccountError catch (e) {
      setState(() => error = v5Error(e));
      return;
    } catch (_) {
      setState(() => error = '请核对本页必填内容和具体记录。');
      return;
    }
    final epoch = widget.api.session.epoch, party = widget.api.owner();
    if (op == null &&
        !await v5Confirm(
            context,
            widget.api,
            widget.action,
            [
              for (final f in widget.fields)
                tradeFact(
                    f.label,
                    f.type == 'bool'
                        ? values[f.keyName] == true
                            ? '已勾选'
                            : '未勾选'
                        : f.type == 'slots'
                            ? (values[f.keyName] as List? ?? [])
                                .map((slot) =>
                                    '${v5LocalDate(slot['starts_at'])} 至 ${v5LocalDate(slot['ends_at'])}')
                                .join('\n')
                            : f.choices?[values[f.keyName]] ??
                                values[f.keyName]),
              ...widget.facts,
              ...?widget.factsBuilder?.call(values)
            ],
            theme: Theme.of(context))) {
      return;
    }
    if (epoch != widget.api.session.epoch ||
        party != widget.api.session.partyId) {
      return;
    }
    widget.api.check(epoch, party);
    if (!mounted || busy || completed) return;
    final t = ++ticket;
    setState(() {
      busy = true;
      error = null;
      notice = null;
    });
    _frame?.formChanged();
    try {
      final recovered = op == null
          ? null
          : await widget.api.session.recoverCommitted(
              'POST', widget.api.path(widget.suffix), actingParty: party,
              validate: (d) {
              widget.parse(d);
            });
      if (op != null &&
          recovered == null &&
          !originalOperationKinds.containsKey(widget.api.path(widget.suffix))) {
        await widget.reload?.call();
      }
      if (op == null) await widget.beforeSubmit?.call(body);
      widget.api.check(epoch, party);
      if (!mounted || t != ticket) return;
      final result = recovered ??
          await widget.api.post<Map<String, dynamic>>(widget.suffix, body, (d) {
            widget.parse(d);
            return d;
          }, version: op?['version'] ?? version);
      widget.api.check(epoch, party);
      if (!mounted || t != ticket) return;
      setState(() {
        completed = true;
        notice = '服务器已记录本次操作，请按实际状态继续。';
      });
      widget.onSuccess?.call(result);
    } on AccountError catch (e) {
      if (mounted && t == ticket) {
        setState(() {
          error = v5Error(e, writing: true);
          if (e.status == 412 ||
              [
                'WALLET_RULE_CHANGED',
                'STOCK_OFFER_CHANGED',
                'AUDITION_OFFER_CHANGED',
                'SUPPLEMENT_CHANGED'
              ].contains(e.code)) {
            conflict = true;
            fresh = false;
            reviewed = false;
          }
        });
      }
    } finally {
      if (mounted && t == ticket) setState(() => busy = false);
      _frame?.formChanged();
    }
  }

  Widget choiceField(V5Field field, bool enabled) {
    final selected = field.choices!.containsKey(values[field.keyName])
        ? values[field.keyName] as String
        : null;
    final dropdown = DropdownButtonFormField<String>(
        initialValue: selected,
        isExpanded: true,
        isDense: !field.wrapChoices,
        itemHeight: field.wrapChoices ? null : kMinInteractiveDimension,
        style:
            field.wrapChoices ? Theme.of(context).textTheme.bodyMedium : null,
        decoration: InputDecoration(labelText: field.label),
        selectedItemBuilder: field.wrapChoices
            ? (context) => [
                  for (final value in field.choices!.values)
                    Padding(
                        padding: const EdgeInsets.symmetric(vertical: 12),
                        child: Text(value,
                            maxLines: 2,
                            softWrap: true,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.bodyMedium)),
                ]
            : null,
        items: field.choices!.entries
            .map((entry) => DropdownMenuItem(
                value: entry.key,
                child: Text(entry.value,
                    softWrap: field.wrapChoices,
                    overflow: field.wrapChoices
                        ? TextOverflow.visible
                        : TextOverflow.ellipsis)))
            .toList(),
        onChanged: enabled ? (value) => change(field.keyName, value) : null,
        validator: (value) =>
            field.required && value == null ? '请选择${field.label}' : null);
    if (!field.wrapChoices) return dropdown;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      dropdown,
      if (selected != null)
        ExpansionTile(
            key: ValueKey('v5-choice-detail-${field.keyName}'),
            tilePadding: EdgeInsets.zero,
            childrenPadding: const EdgeInsets.only(bottom: 16),
            title: const Text('查看完整选中内容', style: TextStyle(fontSize: 14)),
            children: [
              Align(
                  alignment: Alignment.centerLeft,
                  child: SelectableText(field.choices![selected]!,
                      style: const TextStyle(fontSize: 14, height: 1.6))),
            ]),
    ]);
  }

  bool get _requiredReady =>
      !widget.disableUntilRequired ||
      widget.fields.where((f) => f.required).every((f) {
        final value = controllers[f.keyName]?.text ?? values[f.keyName];
        if (f.choices != null) return f.choices!.containsKey(value);
        if (f.type == 'bool') return value == true;
        if (f.type == 'slots') return value is List && value.isNotEmpty;
        return value is String && value.trim().isNotEmpty;
      });

  Widget _action() {
    final op = pending;
    return tradeButton(
        op != null ? '恢复原请求核对' : widget.action,
        busy ||
                completed ||
                op == null &&
                    (!widget.canSubmit ||
                        !_requiredReady ||
                        conflict && !reviewed)
            ? null
            : submit);
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final footerOwner =
        context.dependOnInheritedWidgetOfExactType<_V5ActionScope>()?.form;
    final op = pending,
        locked = busy || op != null,
        enabled = !locked && !completed;
    return PopScope(
        canPop: _frame != null || !locked && !dirty,
        onPopInvokedWithResult: (didPop, result) async {
          if (didPop || _frame != null || _confirmingLeave) return;
          if (locked) {
            ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(content: Text('操作结果尚未确认，请先恢复原请求核对。')));
            return;
          }
          _confirmingLeave = true;
          final leave = await _v5DiscardChanges(context, widget.api.session);
          _confirmingLeave = false;
          if (!context.mounted || !leave || busy || pending != null) return;
          if (Navigator.canPop(context)) {
            Navigator.pop(context);
          } else {
            Navigator.pushReplacementNamed(context, '/my');
          }
        },
        child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (busy) const LinearProgressIndicator(),
              if (error != null) appNotice(error!, icon: Icons.error_outline),
              if (notice != null) appNotice(notice!),
              if (op != null) appNotice('本次结果待核对，保留原内容、原版本及同一次操作标识。'),
              Form(
                  key: form,
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (final f in widget.fields) ...[
                          ...?widget.beforeField
                              ?.call(f, values, change, enabled),
                          Padding(
                              padding: const EdgeInsets.only(bottom: 16),
                              child: f.type == 'bool'
                                  ? CheckboxListTile(
                                      contentPadding: EdgeInsets.zero,
                                      title: Text(f.label),
                                      value: values[f.keyName] == true,
                                      onChanged: enabled
                                          ? (v) => change(f.keyName, v == true)
                                          : null)
                                  : f.type == 'slots'
                                      ? v5SlotsField(context,
                                          value: values[f.keyName],
                                          enabled: enabled,
                                          onChanged: (v) =>
                                              change(f.keyName, v))
                                      : f.type == 'datetime'
                                          ? v5DateField(context,
                                              label: f.label,
                                              value: values[f.keyName],
                                              controller:
                                                  controllers[f.keyName],
                                              enabled: enabled &&
                                                  (widget.dateBounds == null ||
                                                      widget.dateBounds!(f, values) !=
                                                          null),
                                              dateRange: widget.dateBounds
                                                  ?.call(f, values),
                                              required: f.required,
                                              onChanged: (v) =>
                                                  change(f.keyName, v))
                                          : f.choices != null
                                              ? choiceField(f, enabled)
                                              : TextFormField(
                                                  controller:
                                                      controllers[f.keyName],
                                                  enabled: enabled,
                                                  minLines: f.type == 'multiline'
                                                      ? 3
                                                      : 1,
                                                  maxLines:
                                                      f.type == 'multiline'
                                                          ? 8
                                                          : 1,
                                                  maxLength: f.maxLength ??
                                                      (f.type == 'multiline'
                                                          ? 8000
                                                          : 500),
                                                  keyboardType: ['money', 'int']
                                                          .contains(f.type)
                                                      ? const TextInputType.numberWithOptions(
                                                          decimal: true)
                                                      : TextInputType.text,
                                                  decoration: InputDecoration(labelText: f.label, helperText: f.hint),
                                                  validator: (v) => f.required && (v == null || v.trim().isEmpty) ? '请填写${f.label}' : null)),
                        ],
                        ...?widget.extra?.call(values, change, enabled),
                      ])),
              if (conflict && widget.reload != null) ...[
                tradeButton('读取最新状态并保留输入', busy ? null : latest, outline: true),
                if (fresh)
                  CheckboxListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('我已核对最新记录，确认沿用本页输入办理'),
                      value: reviewed,
                      onChanged: busy
                          ? null
                          : (v) {
                              setState(() => reviewed = v == true);
                              _frame?.formChanged();
                            }),
              ],
              if (footerOwner != this) _action(),
            ]));
  }
}

class V5RecoveryPanel extends StatefulWidget {
  const V5RecoveryPanel(
      {super.key,
      required this.api,
      required this.label,
      required this.restore,
      required this.onRestored});
  final V5Api api;
  final String? Function(String) label;
  final Future<Map<String, dynamic>> Function(String) restore;
  final void Function(Map<String, dynamic>) onRestored;
  @override
  State<V5RecoveryPanel> createState() => _V5RecoveryPanelState();
}

class _V5RecoveryPanelState extends State<V5RecoveryPanel> {
  String? error;
  bool busy = false;
  Future<void> restore(String path) async {
    final epoch = widget.api.session.epoch, p = widget.api.owner();
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final r = await widget.restore(path);
      widget.api.check(epoch, p);
      if (mounted) widget.onRestored(r);
    } on AccountError catch (e) {
      if (mounted) setState(() => error = v5Error(e, writing: true));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
      animation: widget.api,
      builder: (context, _) {
        final ops = widget.api.pendingOperations
            .where((p) => widget.label(p['path']) != null)
            .toList();
        return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (error != null) appNotice(error!),
              for (final op in ops)
                tradeSection('原操作结果待核对', [
                  Text(widget.label(op['path'])!),
                  appNotice('保留本次原内容、原版本和操作标识。先读取本人原记录，再恢复同一次请求；不另造新操作。'),
                  if (op['body'] is Map)
                    for (final k in ['title', 'reason', 'purpose'])
                      if (op['body'][k] is String) Text(op['body'][k]),
                  tradeButton(
                      '恢复原${widget.label(op['path'])}请求',
                      busy || widget.api.writes > 0
                          ? null
                          : () => restore(op['path']),
                      outline: true),
                ]),
            ]);
      });
}
