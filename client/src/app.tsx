import {
  ChakraProvider,
  Flex,
  extendTheme,
} from '@chakra-ui/react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

import {Shell} from './features/shell';
import {PwaProvider, PwaStatus} from './features/pwa';
import {COLORS} from './constants';

const queryClient = new QueryClient({defaultOptions: {mutations: {networkMode: 'always', retry: false}}})
const darkModeManager = {
  type: 'localStorage' as const,
  get: () => 'dark' as const,
  set: () => undefined,
}
const theme = extendTheme({
  config: {
    initialColorMode: 'dark',
    useSystemColorMode: false,
  },
  styles: {
    global: {
      body: {
        transitionProperty: 'background-color',
        transitionDuration: 'normal',
      },
    },
  },
  components: {
    Alert: {
      variants: {
        workout: {
          container: {background: '#132f44', color: '#C7DFEF', border: '1px solid rgba(90,158,208,.3)', borderRadius: '4px'},
          icon: {color: '#5A9ED0'},
        },
      },
    },
  },
})

const AppContent = () => {
  return (
    <Flex
      justify='flex-start'
      align='stretch'
      background={COLORS.blue}
      minHeight='100vh'
      width='100%'
      direction='column'
      pt='env(safe-area-inset-top)'
    >
      <PwaStatus />
      <Shell />
    </Flex>
  )
}

const App = () => {
  return (
    <ChakraProvider theme={theme} colorModeManager={darkModeManager}
      toastOptions={{defaultOptions: {variant: 'workout', position: 'top-right', duration: 2500, isClosable: true}}}>
      <QueryClientProvider client={queryClient}>
        <PwaProvider><AppContent /></PwaProvider>
      </QueryClientProvider>
    </ChakraProvider>
  )
}

export default App
