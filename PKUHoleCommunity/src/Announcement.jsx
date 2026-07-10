import React, { Component } from 'react';
import { API, is_admin_token } from './flows_api';
import { Time } from './infrastructure/widgets';

import './Announcement.css';

// 顶部公告栏：所有人可见；管理员额外看到「发布公告」与每条公告的删除按钮。
export class AnnouncementBoard extends Component {
  constructor(props) {
    super(props);
    this.state = { list: [], loaded: false, composing: false, draft: '' };
  }

  componentDidMount() {
    this.load();
  }

  load() {
    API.get_announcements(this.props.token)
      .then((json) => this.setState({ list: json.data || [], loaded: true }))
      .catch((e) => {
        console.error(e);
        this.setState({ loaded: true });
      });
  }

  submit_announcement() {
    const text = this.state.draft.trim();
    if (!text) {
      alert('公告内容不能为空');
      return;
    }
    API.post_announcement(text, this.props.token)
      .then(() => this.setState({ composing: false, draft: '' }, () => this.load()))
      .catch((e) => {
        alert('发布失败：' + e);
        console.error(e);
      });
  }

  delete_announcement(id) {
    if (!window.confirm('删除这条公告？')) return;
    API.delete_announcement(id, this.props.token)
      .then(() => this.load())
      .catch((e) => {
        alert('删除失败：' + e);
        console.error(e);
      });
  }

  render() {
    const admin = is_admin_token(this.props.token);
    if (!this.state.list.length && !admin) return null;

    return (
      <div className="announcement-board">
        {this.state.list.map((a) => (
          <div className="flow-item-row aux-margin" key={a.id}>
            <div className="box box-info announcement-item">
              {admin && (
                <a
                  className="announcement-del"
                  title="删除公告"
                  onClick={() => this.delete_announcement(a.id)}
                >
                  <span className="icon icon-close" />
                </a>
              )}
              <p className="announcement-head">
                <span className="icon icon-pin" />
                &nbsp;<b>公告</b>
              </p>
              <pre className="announcement-text">{a.text}</pre>
              <p className="announcement-time">
                <small>
                  <Time stamp={a.timestamp} />
                </small>
              </p>
            </div>
          </div>
        ))}
        {admin && (
          <div className="flow-item-row aux-margin">
            {this.state.composing ? (
              <div className="box box-tip announcement-compose">
                <textarea
                  className="announcement-compose-input"
                  rows="4"
                  maxLength={500}
                  autoFocus
                  value={this.state.draft}
                  placeholder="输入公告内容，支持换行，最多 500 字"
                  onChange={(e) => this.setState({ draft: e.target.value })}
                />
                <div className="announcement-compose-actions">
                  <button type="button" onClick={() => this.submit_announcement()}>
                    <span className="icon icon-send" />
                    &nbsp;发布
                  </button>
                  <button
                    type="button"
                    className="announcement-compose-cancel"
                    onClick={() => this.setState({ composing: false, draft: '' })}
                  >
                    取消
                  </button>
                </div>
              </div>
            ) : (
              <div className="box box-tip announcement-admin-bar">
                <a onClick={() => this.setState({ composing: true })}>
                  <span className="icon icon-plus" />
                  &nbsp;发布新公告（管理员）
                </a>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
}
