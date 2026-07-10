import React, { Component } from 'react';
import { Flow } from './Flows';
import { AnnouncementBoard } from './Announcement';
import { Title } from './Title';
import { Sidebar } from './Sidebar';
import { PressureHelper } from './PressureHelper';
import { TokenCtx } from './UserAction';
import { load_config, bgimg_style } from './Config';
import { listen_darkmode } from './infrastructure/functions';
import { PLANA_ROOT } from './infrastructure/const';
import { LoginPopup, TitleLine } from './infrastructure/widgets';
import { cache } from './cache';

const MAX_SIDEBAR_STACK_SIZE = 10;

class App extends Component {
  constructor(props) {
    super(props);
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = window.location.hash.startsWith('#token=')
      ? new URLSearchParams(window.location.hash.slice(1))
      : null;
    const transferredToken =
      searchParams.get('token') || (hashParams && hashParams.get('token'));
    const initialPid = searchParams.get('pid');
    if (transferredToken) {
      localStorage.setItem('TOKEN', transferredToken);
      searchParams.delete('token');
      const nextSearch = searchParams.toString();
      window.history.replaceState(
        {},
        document.title,
        window.location.pathname + (nextSearch ? `?${nextSearch}` : ''),
      );
    }
    load_config();
    listen_darkmode(
      { default: undefined, light: false, dark: true }[
        window.config.color_scheme
      ],
    );
    this.state = {
      sidebar_stack: [[null, null]], // list of [status, content]
      mode: initialPid ? 'single' : 'list', // list, single, search, attention
      search_text: initialPid ? '#' + initialPid : null,
      flow_render_key: +new Date(),
      token: localStorage['TOKEN'] || null,
    };
    this.show_sidebar_bound = this.show_sidebar.bind(this);
    this.set_mode_bound = this.set_mode.bind(this);
    this.on_pressure_bound = this.on_pressure.bind(this);
    this.open_post_from_message_bound = this.open_post_from_message.bind(this);
  }

  componentDidMount() {
    cache(); // init indexeddb
    if (this.state.token) {
      fetch(PLANA_ROOT + 'api/me', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: this.state.token }),
      })
        .then((response) => {
          if (response.status === 401 || response.status === 400) {
            localStorage['TOKEN'] = '';
            this.setState({ token: null });
          }
        })
        .catch(() => {});
    }
    window.addEventListener(
      'plana-open-post',
      this.open_post_from_message_bound,
    );
  }

  componentWillUnmount() {
    window.removeEventListener(
      'plana-open-post',
      this.open_post_from_message_bound,
    );
  }

  static is_darkmode() {
    if (window.config.color_scheme === 'dark') return true;
    if (window.config.color_scheme === 'light') return false;
    else {
      // 'default'
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
  }

  on_pressure() {
    if (this.state.sidebar_stack.length > 1)
      this.show_sidebar(null, null, 'clear');
    else this.set_mode('list', null);
  }

  show_sidebar(title, content, mode = 'push') {
    this.setState((prevState) => {
      let ns = prevState.sidebar_stack.slice();
      if (mode === 'push') {
        if (ns.length === 1) {
          document.body.style.top = `-${window.scrollY}px`;
          document.body.style.position = 'fixed';
          document.body.style.width = '100vw'; // Be responsive with fixed position
        }
        if (ns.length > MAX_SIDEBAR_STACK_SIZE) ns.splice(1, 1);
        ns = ns.concat([[title, content]]);
      } else if (mode === 'pop') {
        if (ns.length === 1) return;
        if (ns.length === 2) {
          const scrollY = document.body.style.top;
          document.body.style.position = '';
          document.body.style.top = '';
          document.body.style.width = '';
          window.scrollTo(0, parseInt(scrollY || '0') * -1);
        }
        ns.pop();
      } else if (mode === 'replace') {
        ns.pop();
        ns = ns.concat([[title, content]]);
      } else if (mode === 'clear') {
        const scrollY = document.body.style.top;
        document.body.style.position = '';
        document.body.style.top = '';
        document.body.style.width = '';
        window.scrollTo(0, parseInt(scrollY || '0') * -1);
        ns = [[null, null]];
      } else throw new Error('bad show_sidebar mode');
      return {
        sidebar_stack: ns,
      };
    });
  }

  set_mode(mode, search_text) {
    this.setState({
      mode: mode,
      search_text: search_text,
      flow_render_key: +new Date(),
    });
  }

  open_post_from_message(event) {
    const pid = event && event.detail && event.detail.pid;
    if (!pid) return;
    this.show_sidebar(null, null, 'clear');
    window.scrollTo(0, 0);
    this.set_mode('single', '#' + pid);
  }

  render() {
    return (
      <TokenCtx.Provider
        value={{
          value: this.state.token,
          set_value: (x) => {
            localStorage['TOKEN'] = x || '';
            this.setState({
              token: x,
            });
          },
        }}
      >
        <PressureHelper callback={this.on_pressure_bound} />
        <div className="bg-img" style={bgimg_style()} />
        <Title
          show_sidebar={this.show_sidebar_bound}
          set_mode={this.set_mode_bound}
          mode={this.state.mode}
        />
        <TokenCtx.Consumer>
          {(token) => (
            <div className="left-container">
              {!token.value && (
                <>
                  <div className="flow-item-row aux-margin">
                    <div className="box box-tip">
                    <p>
                      <LoginPopup token_callback={token.set_value}>
                        {(do_popup) => (
                          <a onClick={do_popup}>
                            <span className="icon icon-login" />
                            &nbsp;登录到墨大树洞经典版
                          </a>
                        )}
                      </LoginPopup>
                    </p>
                    </div>
                  </div>
                  <div className="flow-item-row aux-margin">
                    <div className="box box-tip">
                      <p>
                      <a onClick={() => { window.location.href = '/'; }}>
                        <span className="icon icon-forward" />
                        &nbsp;前往墨大树洞
                      </a>
                      </p>
                    </div>
                  </div>
                </>
              )}
              {token.value ? (
                <>
                  <AnnouncementBoard token={token.value} />
                  <Flow
                    key={this.state.flow_render_key}
                    show_sidebar={this.show_sidebar_bound}
                    mode={this.state.mode}
                    search_text={this.state.search_text}
                    token={token.value}
                  />
                </>
              ) : (
                <TitleLine text="请登录后查看内容" />
              )}
              <br />
            </div>
          )}
        </TokenCtx.Consumer>
        <Sidebar
          show_sidebar={this.show_sidebar_bound}
          stack={this.state.sidebar_stack}
        />
      </TokenCtx.Provider>
    );
  }
}

export default App;
