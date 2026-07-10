import React, { Component, PureComponent } from 'react';
import ReactDOM from 'react-dom';

import TimeAgo from 'react-timeago';
import chineseStrings from 'react-timeago/lib/language-strings/zh-CN';
import buildFormatter from 'react-timeago/lib/formatters/buildFormatter';

import './global.css';
import './widgets.css';

import appicon_hole from './appicon/melbourne-treehole.svg';
import appicon_client from './appicon/client.svg';
import appicon_unimelb from './appicon/unimelb.png';
import { get_json, API_VERSION_PARAM } from './functions';
import { MelbourneLoginModal } from '../MelbourneLoginModal';

const LMS_ICON = 'https://canvas.lms.unimelb.edu.au/favicon.ico';

function pad2(x) {
  return x < 10 ? '0' + x : '' + x;
}
export function format_time(time) {
  return `${time.getMonth() + 1}-${pad2(
    time.getDate(),
  )} ${time.getHours()}:${pad2(time.getMinutes())}:${pad2(time.getSeconds())}`;
}
const chinese_format = buildFormatter(chineseStrings);
export function Time(props) {
  const time = new Date(props.stamp * 1000);
  return (
    <span>
      <TimeAgo
        date={time}
        formatter={chinese_format}
        title={time.toLocaleString('zh-CN', {
          timeZone: 'Asia/Shanghai',
          hour12: false,
        })}
      />
      &nbsp;
      {format_time(time)}
    </span>
  );
}

export function TitleLine(props) {
  return (
    <p className="centered-line title-line aux-margin">
      <span className="black-outline">{props.text}</span>
    </p>
  );
}

export function GlobalTitle(props) {
  return (
    <div className="aux-margin">
      <div className="title">
        <p className="centered-line">{props.text}</p>
      </div>
    </div>
  );
}

const FALLBACK_APPS = {
  // id, text, url, icon_normal, icon_hover, new_tab
  bar: [
    ['hole', '树洞', '/hole', appicon_hole, null, false],
    [
      'imasugu',
      'my.unimelb',
      'https://my.unimelb.edu.au/',
      appicon_unimelb,
      appicon_unimelb,
      true,
    ],
    [
      'syllabus',
      'LMS',
      'https://canvas.lms.unimelb.edu.au/',
      LMS_ICON,
      LMS_ICON,
      true,
    ],
    [
      'homepage',
      '客户端',
      'https://github.com/MrTangLuyao/melboard',
      appicon_client,
      null,
      true,
    ],
  ],
  dropdown: [],
  fix: {},
};
export class AppSwitcher extends Component {
  constructor(props) {
    super(props);
    this.state = {
      apps: FALLBACK_APPS,
    };
  }

  render() {
    const cur_id = this.props.appid;

    function app_elem(
      [id, title, url, icon_normal, icon_hover, new_tab],
      no_class = false,
      ref = null,
    ) {
      return (
        <a
          ref={ref}
          key={id}
          className={
            no_class
              ? null
              : 'no-underline app-switcher-item' +
                (id === cur_id ? ' app-switcher-item-current' : '')
          }
          href={url}
          target={new_tab ? '_blank' : '_self'}
        >
          {!!icon_normal && [
            <img
              key="normal"
              src={icon_normal}
              className="app-switcher-logo-normal"
            />,
            <img
              key="hover"
              src={icon_hover || icon_normal}
              className="app-switcher-logo-hover"
            />,
          ]}
          <span>{title}</span>
        </a>
      );
    }

    // The Melbourne Treehole prototype has no “more” menu or client link.

    return (
      <div className="app-switcher">
        <span className="app-switcher-desc app-switcher-left">墨大树洞</span>
        {this.state.apps.bar.map((app) => app_elem(app))}
        {/* “更多”下拉菜单：当前原型不需要，保留以下代码作为后续扩展参考。
        {!!this.state.apps.dropdown.length && (
          <div
            className={
              'app-switcher-item app-switcher-dropdown ' +
              (dropdown_cur_app ? ' app-switcher-item-current' : '')
            }
          >
            <p className="app-switcher-dropdown-title">
              {!!dropdown_cur_app
                ? app_elem(
                    (() => {
                      const [
                        id,
                        title,
                        _url,
                        icon_normal,
                        icon_hover,
                        _new_tab,
                      ] = dropdown_cur_app;
                      return [
                        id,
                        title + '▾',
                        null,
                        icon_normal,
                        icon_hover,
                        false,
                      ];
                    })(),
                    true,
                  )
                : app_elem(
                    [
                      '-placeholder-elem',
                      '更多▾',
                      null,
                      appicon_dropdown,
                      appicon_dropdown_rev,
                      false,
                    ],
                    true,
                  )}
            </p>
            {this.state.apps.dropdown.map((app) => {
              const ref = React.createRef();
              return (
                <p
                  key={app[0]}
                  className="app-switcher-dropdown-item"
                  onClick={(e) => {
                    if (!e.target.closest('a') && ref.current)
                      ref.current.click();
                  }}
                >
                  {app_elem(app, true, ref)}
                </p>
              );
            })}
          </div>
        )} */}
        <span className="app-switcher-desc app-switcher-right">网页版</span>
      </div>
    );
  }
}

export class LoginPopup extends Component {
  constructor(props) {
    super(props);
    this.state = {
      popup_show: false,
    };
    this.on_popup_bound = this.on_popup.bind(this);
    this.on_close_bound = this.on_close.bind(this);
  }

  on_popup() {
    this.setState({
      popup_show: true,
    });
  }
  componentDidMount() {
    if (this.props.auto_open) this.on_popup();
  }
  componentDidUpdate(prevProps) {
    if (this.props.auto_open && !prevProps.auto_open && !this.state.popup_show)
      this.on_popup();
  }
  on_close() {
    this.setState({
      popup_show: false,
    });
  }

  render() {
    return (
      <>
        {this.props.children(this.on_popup_bound)}
        {this.state.popup_show && <MelbourneLoginModal token={this.props.token_callback} onSuccess={this.props.token_callback} onClose={this.on_close_bound} initialMode={this.props.initial_mode} currentToken={this.props.current_token} />}
      </>
    );
  }
}
