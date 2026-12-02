"""Render and validate PM04 records without changing claims or acceptance counts."""
from pathlib import Path
import argparse
import hashlib
import json
import re

ROOT = Path(__file__).resolve().parents[1]
PM = ROOT / 'docs/pm04'
ORIGINAL = ROOT / 'docs/sources/pm04-20261118/original'


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def serialized(value):
    return json.dumps(value, ensure_ascii=False, indent=2) + '\n'


def views(cycle):
    definitions = read(ORIGINAL / 'pm04/PM04_TASKS.json')
    g2 = cycle.get('g2_first_batch')
    for task, live in zip(definitions['tasks'], cycle['tasks']):
        assert task['id'] == live['id'], 'PM04_TASK_ORDER_CHANGED'
        task['status'] = live['claim_status']
        task['execution_status'] = live['execution_status']
        task['claimed_by'] = live.get('claimed_by', [])
        task['claim_scope'] = live.get('claim_scope', '')
    html = (ORIGINAL / 'pm04/PM04_DASHBOARD.html').read_text(encoding='utf-8')
    html = re.sub(r'(<script type="application/json" id="data">).*?(</script>)',
                  lambda m: m[1] + json.dumps(definitions, ensure_ascii=False).replace('</', '<\\/') + m[2],
                  html, flags=re.S)
    html = html.replace('下方任务都是 <b>建议待认领</b>，不能视为实际分配或验收通过。',
                        '下方领取状态来自本次仓库台账，未领取项仍为建议，不能代队友认领或验收。')
    html = html.replace('${esc(t.priority)} · 待领取', '${esc(t.priority)} · ${esc(t.execution_status)}')
    html = html.replace('建议责任：${esc(t.owner)}',
                        '建议责任：${esc(t.owner)}；实际领取：${esc(t.claimed_by.join("、") || "未领取")}')
    html = html.replace('<small>JT-03 / BE-05 / FE-06</small>', '<small>JT-03</small>')
    html = html.replace('<small>QA-07</small>', '<small>QA-07 / PM-04 / BE-05 / FE-06</small>')
    html = html.replace('<div class="links"><a href="https://github.com/Bill-Billion/jingjing/pull/40">',
                        '<div class="links"><a href="README.md">当前执行入口</a><a href="https://github.com/Bill-Billion/jingjing/pull/40">', 1)
    lines = ['# PM04 当前任务驾驶舱', '',
             '> 本页由 board.json 的 PM04 记录生成；原需求、历史统计和原件保留。', '',
             '[执行入口](README.md) · [计划](PM04_PLAN.md) · [原需求冻结](PM04_REQUIREMENTS_FREEZE_20261118.md)', '',
             '|任务|阶段|建议负责人|实际领取|执行状态|', '|---|---|---|---|---|']
    for task in cycle['tasks']:
        lines.append('|{}|{}|{}|{}|{}|'.format(task['id'], task['phase'], task['owner_suggested'],
                     '、'.join(task.get('claimed_by', [])) or '待本人领取', task['execution_status']))
    lines += ['', '共同节奏：独立开发、集中交付，再固定双方版本整批联测，最后维护者实际审阅。', '',
              ('G0 技术基线 CI 已通过，待正式审阅。G1 所列原生范围 17/18 组和 12/12 链，实体范围 6/8，G18 部分。G2 按原义务继续。G3 发布 NO-GO。'
               if g2 else 'G0 尚未通过；G1 有局部历史证据；G2 原151条含后置未成年人专项必须全覆盖；G3 发布 NO-GO。'), '',
              'PR40历史：App 1155通过/74失败/1跳过；18组0/18、12整链部分、151条19/124/8不变。', '',
              'JT-03 原正式认领只覆盖后端准备；前端局部实测与整批正式验收分别记录。', '',
              '更新领取：本人修改 board.json#pm04_cycle_20261118，再运行 python scripts/pm04_check.py --render。', '']
    if cycle.get('frontend_update') and not g2:
        lines += ['[前端联测证据和页面收尾清单](../reviews/pm04/JOINED_17_SCOPE_EVIDENCE.md)：当前 PR41 前后端 CI 已通过；JT-03 有本地局部证据，Android 模拟器和正式验收未完成。', '']
    if g2:
        lines[1:1] = ['', '**当前为 PM04 G2 第一批交付，等待 FE-06 回执、产品/法务决定及联合验收。**', '',
                      '[第一批回执]({}) · [后端矩阵]({}) · [前端交接]({}) · [易用性清单]({})'.format(
                          g2['report'].removeprefix('docs/pm04/'), g2['backend_matrix'].replace('docs/', '../', 1),
                          g2['frontend_handoff'].replace('docs/', '../', 1), g2['usability'].replace('docs/', '../', 1)), '',
                      '本批后端候选 `{}`。正式验收保留 19 通过、124 部分、8 未运行。'.format(g2['candidate'][:8])]
        html = html.replace('<body>', '<body><div style="padding:16px;background:#fff3cd;color:#222">'
                            '当前：PM04 G2 第一批交付。G0 技术 CI 已通过，G1 为所列范围证据，正式验收待签。'
                            '<a href="PM04_DASHBOARD.md">第一批回执、前端交接和易用性入口</a></div>', 1)
        if cycle.get('g2_frontend_delivery'):
            fe = cycle['g2_frontend_delivery']
            link = fe['report'].replace('docs/', '../', 1)
            lines[2] = '**当前为 PM04 G2 前端差量交付。定位待 Android 验证，FE-06 待主动休息提醒联动，联合验收未开始。**'
            lines[6:6] = ['[前端交付回执]({})（源码 `{}`）。'.format(link, fe['source_candidate'][:8]), '']
            html = html.replace('当前：PM04 G2 第一批交付。', '当前：PM04 G2 前端差量交付，等待联合验证。', 1)
    elif cycle.get('qa18_execution'):
        qa = cycle['qa18_execution']
        lines[1:1] = ['', '**当前为 PM04 G1 原18组统一机测，下面旧独立开发节奏保留为历史。**', '',
                      '[G1执行入口](qa18/README.md) · [实际运行回执](qa18/RUN_REPORT.md) · [前端机测交接](qa18/FRONTEND_HANDOFF.md)', '',
                      '测试总负责人：{}；运行批次：`{}`；阶段：{}。'.format(qa['lead'], qa['run_id'], qa['stage']), '',
                      '顺序：首轮发现 → 集中修复 → 最终同版18组/12链完整回归 → 安装包人工体验 → 原151标准签收。', '',
                      '机器执行事实独立于正式验收计数；缺件、失败及未测项见本轮回执。']
        html = html.replace('<body>', '<body><div style="padding:16px;background:#fff3cd;color:#222">'
                            '当前：PM04 G1 原18组统一机测。下方旧阶段快照为历史。'
                            '<a href="qa18/README.md">本轮入口</a> · '
                            '<a href="qa18/RUN_REPORT.md">实际运行回执</a> · '
                            '<a href="qa18/FRONTEND_HANDOFF.md">前端交接</a></div>', 1)
    return {'PM04_CYCLE.json': serialized(cycle), 'PM04_TASKS.json': serialized(definitions),
            'PM04_DASHBOARD.html': html, 'PM04_DASHBOARD.md': '\n'.join(lines)}


def main(render=False):
    board = read(ROOT / 'docs/tasks/board.json')
    cycle = board['pm04_cycle_20261118']
    source = read(ORIGINAL / 'pm04/PM04_CYCLE.json')
    assert cycle['snapshot'] == source['snapshot'], 'HISTORICAL_SNAPSHOT_CHANGED'
    assert cycle['task_ids'] == source['task_ids'], 'ORIGINAL_TASK_IDS_CHANGED'
    assert len(cycle['tasks']) == 8 and len(board['tasks']) == 159, 'TASK_COUNT_CHANGED'
    assert board['pm03_joint_20261118']['app_complete'] == {'passed':1155,'failed':74,'skipped':1,'exit_code':1}
    for task, old in zip(cycle['tasks'], source['tasks']):
        for key in ('id', 'title', 'owner_suggested', 'phase', 'priority', 'depends_on', 'output'):
            assert task[key] == old[key], f'ORIGINAL_TASK_DEFINITION_CHANGED: {task["id"]}/{key}'
        assert task['claim_status'] != 'UNCLAIMED' or not task.get('claimed_by'), 'UNCLAIMED_WITH_OWNER'
        if task['id'] in ('PM04-PM-04','PM04-BE-05','PM04-FE-06'):
            if cycle.get('g2_first_batch'):
                assert task.get('required_before_release') is True, 'G2_RELEASE_REQUIREMENT_REMOVED'
            else:
                assert task['execution_status'] == 'NOT_STARTED_REQUIRED_DEFERRED', 'DEFERRED_SCOPE_CHANGED'
    if cycle.get('g2_first_batch'):
        for field in ('report','backend_matrix','frontend_handoff','usability','remaining_obligations'):
            assert (ROOT / cycle['g2_first_batch'][field]).is_file(), 'G2_EVIDENCE_MISSING: ' + field
    if cycle.get('g2_frontend_delivery'):
        assert (ROOT / cycle['g2_frontend_delivery']['report']).is_file(), 'G2_FRONTEND_DELIVERY_MISSING'
    manifest = read(ORIGINAL / 'MANIFEST.json')
    for item in manifest['files']:
        raw = (ORIGINAL / item['path']).read_bytes()
        assert len(raw) == item['bytes'] and hashlib.sha256(raw).hexdigest() == item['sha256'], item['path']
    for name, content in views(cycle).items():
        path = PM / name
        if render:
            with path.open('w', encoding='utf-8', newline='\n') as stream:
                stream.write(content)
        assert path.read_text(encoding='utf-8') == content, 'STALE_PM04_VIEW: ' + name
    print(json.dumps({'result':'PASS','original_files':len(manifest['files']),
                      'historical_tasks':len(board['tasks']),'pm04_tasks':8,'application_tests':'NOT_RUN'}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--render', action='store_true')
    main(parser.parse_args().render)
