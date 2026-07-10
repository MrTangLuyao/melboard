import React, { PureComponent } from 'react';
import { AppSwitcher } from './infrastructure/widgets';
import { InfoSidebar, PostForm } from './UserAction';
import { TokenCtx } from './UserAction';
import { MessageViewer } from './Message';

import './Title.css';

const flag_re = /^\/\/setflag ([a-zA-Z0-9_]+)=(.*)$/;

const APP_SWITCHER_ROUTER = {
  树洞: '/',
  'my.unimelb': 'https://my.unimelb.edu.au/',
  LMS: 'https://canvas.lms.unimelb.edu.au/',
  客户端: 'https://github.com/MrTangLuyao/melboard',
};

const COMMON_TAGS = ['选课', '求助', '吐槽', '租房', '二手', '失物招领', '经验贴'];
const CUSTOM_TAG_VALUE = '__custom__';

class ControlBar extends PureComponent {
  constructor(props) {
    super(props);
    this.state = {
      search_text: '',
      selected_tag: '',
      custom_tag: '',
    };
    this.set_mode = props.set_mode;

    this.on_change_bound = this.on_change.bind(this);
    this.on_keypress_bound = this.on_keypress.bind(this);
    this.on_tag_change_bound = this.on_tag_change.bind(this);
    this.do_refresh_bound = this.do_refresh.bind(this);
    this.do_attention_bound = this.do_attention.bind(this);
    this.do_search_bound = this.do_search.bind(this);
  }

  componentDidMount() {
    // 供正文里的 #标签 点击时触发搜索（解耦，不依赖组件层级）
    window.__hole_search = (text) => {
      window.scrollTo(0, 0);
      this.setState({ search_text: '', selected_tag: text, custom_tag: text });
      this.set_mode('search', { keyword: '', tag: text });
    };
    if (window.location.hash) {
      let text = decodeURIComponent(window.location.hash).substr(1);
      if (text.lastIndexOf('?') !== -1)
        text = text.substr(0, text.lastIndexOf('?')); // fuck wechat '#param?nsukey=...'
      this.setState(
        {
          search_text: text,
        },
        () => {
          this.on_keypress({ key: 'Enter' });
        },
      );
    }
  }

  on_change(event) {
    this.setState({
      search_text: event.target.value,
    });
  }

  on_tag_change(event) {
    const value = event.target.value;
    if (value === CUSTOM_TAG_VALUE) {
      const custom = prompt('输入要筛选的标签：');
      if (custom === null) return;
      const tag = custom.trim().replace(/^#+/, '').slice(0, 16);
      if (!tag) {
        this.setState({ selected_tag: '', custom_tag: '' }, this.do_search_bound);
        return;
      }
      this.setState({ selected_tag: tag, custom_tag: tag }, this.do_search_bound);
    } else {
      this.setState({ selected_tag: value }, this.do_search_bound);
    }
  }

  current_tag() {
    return this.state.selected_tag || '';
  }

  on_keypress(event) {
    if (event.key === 'Enter') this.do_search();
  }

  do_search() {
    const text = this.state.search_text.trim();
    const flag_res = flag_re.exec(text);
    if (flag_res) {
      if (flag_res[2]) {
        localStorage[flag_res[1]] = flag_res[2];
        alert(
          'Set Flag ' +
            flag_res[1] +
            '=' +
            flag_res[2] +
            '\nYou may need to refresh this webpage.',
        );
      } else {
        delete localStorage[flag_res[1]];
        alert(
          'Clear Flag ' +
            flag_res[1] +
            '\nYou may need to refresh this webpage.',
        );
      }
      return;
    }

    if (/^#?\d+$/.test(text)) {
      this.set_mode('single', '#' + text.replace(/^#/, ''));
      return;
    }

    const mode = this.props.mode !== 'attention' ? 'search' : 'attention';
    this.set_mode(mode, {
      keyword: text,
      tag: this.current_tag(),
    });
  }

  do_refresh() {
    window.scrollTo(0, 0);
    this.setState({
      search_text: '',
      selected_tag: '',
    });
    this.set_mode('list', null);
  }

  do_attention() {
    window.scrollTo(0, 0);
    this.setState({
      search_text: '',
      selected_tag: '',
    });
    this.set_mode('attention', null);
  }

  render() {
    return (
      <TokenCtx.Consumer>
        {({ value: token }) => (
          <div className="control-bar">
            <a
              className="no-underline control-btn"
              onClick={this.do_refresh_bound}
            >
              <span className="icon icon-refresh" />
              <span className="control-btn-label">最新</span>
            </a>
            {!!token && (
              <a
                className="no-underline control-btn"
                onClick={this.do_attention_bound}
              >
                <span className="icon icon-attention" />
                <span className="control-btn-label">关注</span>
              </a>
            )}
            <input
              className="control-search"
              value={this.state.search_text}
              placeholder={`${
                this.props.mode === 'attention' ? '在关注中' : ''
              }搜索 或 #PID`}
              onChange={this.on_change_bound}
              onKeyPress={this.on_keypress_bound}
            />
            <select
              className="control-tag-select"
              value={
                this.state.selected_tag &&
                !COMMON_TAGS.includes(this.state.selected_tag)
                  ? this.state.selected_tag
                  : this.state.selected_tag
              }
              onChange={this.on_tag_change_bound}
            >
              <option value="">全部标签</option>
              {COMMON_TAGS.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
              {this.state.custom_tag &&
                !COMMON_TAGS.includes(this.state.custom_tag) && (
                  <option value={this.state.custom_tag}>
                    {this.state.custom_tag}
                  </option>
                )}
              <option value={CUSTOM_TAG_VALUE}>自定义...</option>
            </select>
            <button
              type="button"
              className="control-search-submit"
              onClick={this.do_search_bound}
            >
              搜索
            </button>
            {!!token && (
              <a
                className="no-underline control-btn"
                onClick={() => {
                  this.props.show_sidebar(
                    '系统消息',
                    <MessageViewer token={token} />,
                  );
                }}
              >
                <span className="icon icon-about" />
                <span className="control-btn-label">消息</span>
              </a>
            )}
            <a
              className="no-underline control-btn"
              onClick={() => {
                this.props.show_sidebar(
                  '墨大树洞',
                  <InfoSidebar show_sidebar={this.props.show_sidebar} />,
                );
              }}
            >
              <span className={'icon icon-' + (token ? 'about' : 'login')} />
              <span className="control-btn-label">
                {token ? '账户' : '登录'}
              </span>
            </a>
            {!!token && (
              <a
                className="no-underline control-btn"
                onClick={() => {
                  this.props.show_sidebar(
                    '发表树洞',
                    <PostForm
                      token={token}
                      on_complete={() => {
                        this.props.show_sidebar(null, null, 'clear');
                        this.do_refresh();
                      }}
                    />,
                  );
                }}
              >
                <span className="icon icon-plus" />
                <span className="control-btn-label">发表</span>
              </a>
            )}
          </div>
        )}
      </TokenCtx.Consumer>
    );
  }
}

class AppSwitcherHusk extends PureComponent {
  render() {
    return (
      <div id="app-switcher-shell">
        <AppSwitcher appid="hole" />
      </div>
    );
  }

  componentDidMount() {
    const appSwitcher =
      document.getElementById('app-switcher-shell').firstChild;
    const appList = appSwitcher.querySelectorAll('a');
    appList.forEach((el) => {
      if (el.text in APP_SWITCHER_ROUTER)
        el.href = APP_SWITCHER_ROUTER[el.text];
      else if (el.text !== '更多▾') {
        el.style = 'filter: grayscale(100%); opacity: 0.25';
        el.title = '可能失效的按钮';
      }

      if (el.text === '树洞') el.title = '官方版树洞';
    });
  }
}

export function Title(props) {
  return (
    <div className="title-bar">
      {/* <AppSwitcher appid="hole" /> */}
      <AppSwitcherHusk />
      <div className="aux-margin">
        <div className="title">
          <p className="centered-line">
            <span
              onClick={() =>
                props.show_sidebar(
                  '墨大树洞',
                  <InfoSidebar show_sidebar={props.show_sidebar} />,
                )
              }
            >
              墨大树洞
              <small> 经典版</small>
            </span>
          </p>
        </div>
        <ControlBar
          show_sidebar={props.show_sidebar}
          set_mode={props.set_mode}
          mode={props.mode}
        />
      </div>
    </div>
  );
}
