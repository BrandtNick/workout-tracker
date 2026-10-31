import React from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {Box, Button, Flex, Heading, HStack, IconButton, Menu, MenuButton, MenuItem, MenuList, Spinner, Text, VStack} from '@chakra-ui/react';
import {Activity, BarChart2, Plus, TrendingUp, User} from 'react-feather';
import {ApiError, navigate, Profile, request} from './api';
import {Action, ErrorNotice, Field, Page, Quiet} from './ui';
import {tones} from './palette';
import {Workouts, WorkoutChooser, WorkoutDetails} from './workouts';
import {TemplateEditor, WorkoutEditor} from './editor';
import {Templates} from './templates';
import {Settings} from './settings';
import {InstallMenuItem} from './pwa';
import {WEIGHT_TRACKER_ROUTES} from '../constants';

const Progress = React.lazy(() => import('./progress').then(module => ({default: module.Progress})));
const WeightTracker = React.lazy(() => import('../views/weight-tracker'));

const useRoute = () => {
  const [route, setRoute] = React.useState(window.location.hash.slice(1) || '/workouts');
  React.useEffect(() => {
    const change = () => {setRoute(window.location.hash.slice(1) || '/workouts'); window.scrollTo(0, 0);};
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  return route;
};

const Login = () => {
  const [registering, setRegistering] = React.useState(false);
  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');
  const queryClient = useQueryClient();
  const authOptions = useQuery({queryKey: ['auth-options'], queryFn: () => request<{registrationEnabled: boolean}>('/auth/options')});
  const canRegister = authOptions.data?.registrationEnabled === true;
  const mutation = useMutation({mutationFn: () => request<Profile>(registering ? '/users' : '/auth', 'POST', {username, password}),
    onSuccess: user => {
      queryClient.removeQueries({predicate: query => query.queryKey[0] !== 'profile'});
      queryClient.setQueryData(['profile'], user);
      navigate('/workouts');
    }});
  return <Box as='main' width='100%' maxWidth='440px' mx='auto' px='6' py={{base: 16, md: 24}}>
    <Text color={tones.blue} fontSize='sm' letterSpacing='0.08em'>WORKOUT TRACKER</Text>
    <Heading size='xl' mt='4'>{registering ? 'Make it your own' : 'Welcome back'}</Heading>
    <Text color={tones.muted} mt='3'>Your training. Your rhythm. Day by day.</Text>
    <Box as='form' mt='9' onSubmit={(event: React.FormEvent) => {event.preventDefault(); mutation.mutate();}}>
      <VStack align='stretch' spacing='7'>
        <Field label='Username' value={username} autoComplete='username' maxLength={32} isRequired onChange={event => setUsername(event.target.value)} />
        <Field label='Password' type='password' value={password} minLength={4} maxLength={72} autoComplete={registering ? 'new-password' : 'current-password'} isRequired onChange={event => setPassword(event.target.value)} />
        {mutation.isError && <ErrorNotice error={mutation.error} />}
        <Action type='submit' width='100%' isLoading={mutation.isPending}>{registering ? 'Create account' : 'Sign in'}</Action>
      </VStack>
    </Box>
    {canRegister && <Quiet width='100%' mt='4' onClick={() => {setRegistering(!registering); mutation.reset();}}>{registering ? 'Already have an account? Sign in' : 'New here? Create an account'}</Quiet>}
  </Box>;
};

const tabs = [{name: 'Weight', route: '/weight', icon: BarChart2}, {name: 'Workouts', route: '/workouts', icon: Activity}, {name: 'Progress', route: '/progress', icon: TrendingUp}];

export const Shell = () => {
  const route = useRoute();
  const queryClient = useQueryClient();
  const [weightRoute, setWeightRoute] = React.useState<keyof typeof WEIGHT_TRACKER_ROUTES>('show');
  const [expired, setExpired] = React.useState(false);
  const user = useQuery({queryKey: ['profile'], queryFn: () => request<Profile>('/users/me'), retry: false, staleTime: 60000});
  React.useEffect(() => {
    const expire = () => {
      setExpired(true);
      queryClient.removeQueries({predicate: query => query.queryKey[0] !== 'profile'});
      queryClient.resetQueries({queryKey: ['profile']});
    };
    window.addEventListener('session-expired', expire);
    return () => window.removeEventListener('session-expired', expire);
  }, [queryClient]);
  React.useEffect(() => {if (user.data) setExpired(false);}, [user.data]);
  const signOut = useMutation({mutationFn: () => request('/auth', 'DELETE'), onSuccess: async () => {
    queryClient.removeQueries({predicate: query => query.queryKey[0] !== 'profile'});
    await queryClient.resetQueries({queryKey: ['profile']});
    navigate('/workouts');
  }});
  if (user.isLoading) return <Flex minHeight='100vh' align='center' justify='center'><Spinner /></Flex>;
  if (expired || (user.error instanceof ApiError && user.error.status === 401)) return <Login />;
  if (user.isError || !user.data) return <Page><ErrorNotice error={user.error} /><Action onClick={() => user.refetch()}>Try again</Action></Page>;
  const profile = user.data;
  const editMatch = route.match(/^\/workouts\/([a-f\d]{24})\/edit$/);
  const detailMatch = route.match(/^\/workouts\/([a-f\d]{24})$/);
  const templateEditMatch = route.match(/^\/templates\/([a-f\d]{24})\/edit$/);
  const templateFromMatch = route.match(/^\/templates\/from\/([a-f\d]{24})$/);
  const editingTemplate = route === '/templates/new/strength' || route === '/templates/new/cardio' || Boolean(templateEditMatch || templateFromMatch);
  const logging = route === '/workouts/new/strength' || route === '/workouts/new/cardio' || Boolean(editMatch) || editingTemplate;
  return <Box width='100%'>
    {!logging && <Flex as='header' height='72px' px={{base: 4, md: 8}} position='sticky' top='env(safe-area-inset-top)' zIndex='sticky'
      bg='rgba(11,30,46,.95)' backdropFilter='blur(14px)' borderBottom='1px solid' borderColor={tones.border} justify='space-between' align='center'>
      <Button variant='ghost' px='0' fontSize='lg' onClick={() => navigate('/workouts')}>Workout Tracker</Button>
      <HStack spacing='2'>
        {route === '/weight' && <IconButton aria-label='Add weight' variant='outline' borderRadius='4px' borderColor='whiteAlpha.400' icon={<Plus size={18} />} onClick={() => setWeightRoute('new')} />}
        <Menu><MenuButton as={IconButton} aria-label='Your account' variant='ghost' icon={<User size={20} />} />
          <MenuList bg='#0b1e2e' borderColor={tones.border} borderRadius='4px'>
            <Text px='3' py='2' color={tones.muted} fontSize='sm'>{profile.username}</Text>
            <MenuItem bg='transparent' onClick={() => navigate('/settings')}>Settings & streak</MenuItem>
            <InstallMenuItem />
            <MenuItem bg='transparent' onClick={() => signOut.mutate()}>Sign out</MenuItem>
          </MenuList>
        </Menu>
      </HStack>
    </Flex>}
    {signOut.isError && <ErrorNotice error={signOut.error} />}
    <React.Suspense fallback={<Page><Spinner /></Page>}>
    {route === '/workouts' ? <Workouts user={profile} />
      : route === '/workouts/new' ? <WorkoutChooser />
      : route === '/templates' ? <Templates />
      : route === '/templates/new' ? <WorkoutChooser forTemplate />
      : editingTemplate ? <TemplateEditor id={templateEditMatch?.[1]} fromWorkoutId={templateFromMatch?.[1]} type={route.endsWith('cardio') ? 'cardio' : 'strength'} user={profile} />
      : logging ? <WorkoutEditor id={editMatch?.[1]} type={route.endsWith('cardio') ? 'cardio' : 'strength'} user={profile} />
      : detailMatch ? <WorkoutDetails id={detailMatch[1]} user={profile} />
      : route === '/weight' ? <Box pb='90px' sx={{'main': {paddingTop: '32px'}}}><WeightTracker route={weightRoute} setRoute={setWeightRoute} /></Box>
      : route === '/settings' ? <Settings key={profile._id} user={profile} />
      : route === '/progress' ? <Progress />
      : <Page><Heading size='lg'>Page not found</Heading><Quiet onClick={() => navigate('/workouts')}>Back to workouts</Quiet></Page>}
    </React.Suspense>
    {!logging && <Flex as='nav' aria-label='Main navigation' position='fixed' bottom='0' left='0' right='0' zIndex='sticky'
      bg='rgba(11,30,46,.98)' borderTop='1px solid' borderColor={tones.border} justify='center' pb='env(safe-area-inset-bottom)'>
      {tabs.map(({name, route: tabRoute, icon: Icon}) => {
        const active = route.startsWith(tabRoute) || (tabRoute === '/workouts' && route.startsWith('/templates'));
        return <Button key={name} variant='ghost' borderRadius='0' height='72px' flex='1' maxWidth='240px' position='relative'
          aria-current={active ? 'page' : undefined} color={active ? tones.blue : tones.label} onClick={() => navigate(tabRoute)}>
          <VStack spacing='1'><Icon size={21} /><Text fontSize='xs'>{name}</Text></VStack>
          {active && <Box position='absolute' bottom='5px' left='25%' right='25%' height='2px' bg={tones.blue} />}
        </Button>;
      })}
    </Flex>}
  </Box>;
};
